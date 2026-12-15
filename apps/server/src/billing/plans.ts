import { and, eq, gt, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../db/index.js';
import {
  PLANS,
  diagrams,
  planGrants,
  planLimitHits,
  subscriptions,
  teamMembers,
} from '../db/schema.js';
import type { Plan } from '../db/schema.js';
import type { Settings } from '../settings.js';

/** null은 무제한 */
const count = z.number().int().min(0).max(100_000).nullable();

/** 요금제 하나의 한도. 관리자 화면에서 바꾼다 */
export const planLimits = z
  .object({
    /** 가질 수 있는 ERD 수 */
    diagrams: count,
    /** ERD 하나에 편집자로 초대할 수 있는 사람 수(팀원 제외) */
    editors: count,
    /** ERD 하나의 이름 붙인 버전·스냅샷 수 */
    snapshots: count,
    /** 자동 버전을 볼 수 있는 기간(일) */
    versionDays: count,
    /** 가질 수 있는 팀 수(Team 요금제인 팀은 세지 않는다) */
    teams: count,
    /** 팀 하나의 인원(소유자·초대 중인 사람 포함) */
    teamMembers: count,
    /** AI(MCP)로 편집 */
    aiWrite: z.boolean(),
    /** PDF·Excel·SVG 내보내기 */
    exportFiles: z.boolean(),
  })
  .strict();
export type PlanLimits = z.infer<typeof planLimits>;
export type LimitKey = keyof PlanLimits;

export const planSettings = z
  .object({
    /** false면 한도에 걸려도 막지 않고 횟수만 기록한다 */
    enforce: z.boolean(),
    limits: z.object({ FREE: planLimits, PRO: planLimits, TEAM: planLimits }).strict(),
  })
  .strict();
export type PlanSettings = z.infer<typeof planSettings>;

export const DEFAULT_PLAN_SETTINGS: PlanSettings = {
  enforce: false,
  limits: {
    FREE: {
      diagrams: 5,
      editors: 3,
      snapshots: 3,
      versionDays: 7,
      teams: 1,
      teamMembers: 3,
      aiWrite: false,
      exportFiles: false,
    },
    PRO: {
      diagrams: null,
      editors: 10,
      snapshots: 50,
      versionDays: 90,
      teams: 1,
      teamMembers: 3,
      aiWrite: true,
      exportFiles: true,
    },
    TEAM: {
      diagrams: null,
      editors: null,
      snapshots: 200,
      versionDays: 365,
      teams: 1,
      teamMembers: null,
      aiWrite: true,
      exportFiles: true,
    },
  },
};

/** 요금제와 무관한 상한(남용 방지). 한 사람이 가질 수 있는 ERD 수 */
export const MAX_DIAGRAMS_PER_USER = 1000;

const PLAN_NAME: Record<Plan, string> = { FREE: 'Free', PRO: 'Pro', TEAM: 'Team' };

const MESSAGE: Record<LimitKey, (limit: number) => string> = {
  diagrams: (n) => `ERD를 ${n}개까지 만들 수 있습니다.`,
  editors: (n) => `ERD 하나에 편집자를 ${n}명까지 초대할 수 있습니다.`,
  snapshots: (n) => `이름 붙인 버전을 ERD 하나에 ${n}개까지 만들 수 있습니다.`,
  versionDays: (n) => `버전 기록을 최근 ${n}일까지 볼 수 있습니다.`,
  teams: (n) => `팀을 ${n}개까지 만들 수 있습니다.`,
  teamMembers: (n) => `팀 인원이 초대한 사람을 포함해 ${n}명까지입니다.`,
  aiWrite: () => 'AI 연결로는 이 ERD를 읽을 수만 있습니다.',
  exportFiles: () => 'PDF·Excel·SVG로 내보낼 수 없습니다.',
};

/** 거절 응답. QUOTA = 요금제와 무관한 상한, PLAN_LIMIT = 요금제 한도 */
export interface Denial {
  error: 'QUOTA' | 'PLAN_LIMIT';
  message: string;
  /** 걸린 요금제와 한도(PLAN_LIMIT). mine: 요청한 사람이 요금제를 올려 풀 수 있는지 */
  upgrade?: { plan: Plan; limit: LimitKey; mine: boolean };
}

/**
 * 요금제 판단은 모두 여기서 한다.
 * - 사람: 본인의 Pro와, 속한 팀의 Team 중 높은 것(Team은 Pro를 포함한다)
 * - ERD: 소유자의 요금제와 그 ERD가 있는 팀의 요금제 중 높은 것(보는 사람의 요금제는 보지 않는다)
 * - 팀: 그 팀이 Team이면 Team, 아니면 팀 소유자 본인의 요금제
 */
export function createPlans(db: Db, settings: Settings) {
  const granted = or(isNull(planGrants.expiresAt), gt(planGrants.expiresAt, sql`now()`));
  /** 결제가 밀려 다시 시도하는 동안에도 요금제는 유지한다 */
  const paid = inArray(subscriptions.status, ['ACTIVE', 'PAST_DUE']);

  /** 관리자가 부여한 것과 구독한 것 중 가장 높은 요금제 */
  async function best(
    where: (t: typeof planGrants | typeof subscriptions) => SQL | undefined,
  ): Promise<Plan> {
    const rows = await db
      .select({ plan: planGrants.plan })
      .from(planGrants)
      .where(and(granted, where(planGrants)))
      .unionAll(
        db
          .select({ plan: subscriptions.plan })
          .from(subscriptions)
          .where(and(paid, where(subscriptions))),
      );
    return rows.reduce<Plan>(
      (high, r) => (PLANS.indexOf(r.plan) > PLANS.indexOf(high) ? r.plan : high),
      'FREE',
    );
  }
  type Target = typeof planGrants | typeof subscriptions;
  const seatOf = (t: Target, userId: string) =>
    inArray(
      t.teamId,
      db
        .select({ id: teamMembers.teamId })
        .from(teamMembers)
        .where(and(eq(teamMembers.userId, userId), eq(teamMembers.accepted, true))),
    );

  const ofUser = (userId: string) => best((t) => or(eq(t.userId, userId), seatOf(t, userId)));
  /** 팀에서 받은 것을 뺀 본인만의 요금제 */
  const ofUserAlone = (userId: string) => best((t) => eq(t.userId, userId));

  const ofDiagram = (d: { ownerId: string; teamId: string | null }) =>
    best((t) =>
      or(
        eq(t.userId, d.ownerId),
        seatOf(t, d.ownerId),
        d.teamId ? eq(t.teamId, d.teamId) : undefined,
      ),
    );

  const ofTeam = (teamId: string) =>
    best((t) =>
      or(
        eq(t.teamId, teamId),
        inArray(
          t.userId,
          db
            .select({ id: teamMembers.userId })
            .from(teamMembers)
            .where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.role, 'OWNER'))),
        ),
      ),
    );

  /** 관리자가 부여한 Team이 있는 팀인지 */
  const hasGrant = async (teamId: string) =>
    (await db.$count(planGrants, and(granted, eq(planGrants.teamId, teamId)))) > 0;

  /**
   * 한도 확인. used는 지금까지 쓴 양(하나 더 쓰려는 때 부른다).
   * 넘으면 횟수를 기록하고, 적용 중일 때만 거절을 돌려준다
   */
  async function check(plan: Plan, key: LimitKey, used = 0, mine = true): Promise<Denial | null> {
    const limit = settings.plans.limits[plan][key];
    if (typeof limit === 'boolean' ? limit : limit === null || used < limit) return null;
    await db
      .insert(planLimitHits)
      .values({ plan, limitKey: key })
      .onConflictDoUpdate({
        target: [planLimitHits.day, planLimitHits.plan, planLimitHits.limitKey],
        set: { hits: sql`${planLimitHits.hits} + 1` },
      });
    if (!settings.plans.enforce) return null;
    return {
      error: 'PLAN_LIMIT',
      message: `${PLAN_NAME[plan]} 요금제에서는 ${MESSAGE[key](Number(limit))}`,
      upgrade: { plan, limit: key, mine },
    };
  }

  /** 이 사람이 ERD를 하나 더 가질 수 있는지 */
  async function checkNewDiagram(userId: string, offline = false): Promise<Denial | null> {
    const [{ owned } = { owned: 0 }] = await db
      .select({ owned: sql<number>`count(*)::int` })
      .from(diagrams)
      .where(eq(diagrams.ownerId, userId));
    if (owned >= MAX_DIAGRAMS_PER_USER) {
      return {
        error: 'QUOTA',
        message: `ERD는 한 사람당 ${MAX_DIAGRAMS_PER_USER}개까지 만들 수 있습니다. 쓰지 않는 ERD를 지워 주세요.`,
      };
    }
    const denied = await check(await ofUser(userId), 'diagrams', owned);
    // 오프라인에서 이미 만든 ERD를 거절하면 그 브라우저에만 남아 잃어버릴 수 있다
    return offline ? null : denied;
  }

  return {
    ofUser,
    ofUserAlone,
    ofDiagram,
    ofTeam,
    hasGrant,
    check,
    checkNewDiagram,
    /** 지금 적용 중인 한도(기록만 하는 동안은 null) */
    enforced: (plan: Plan): PlanLimits | null =>
      settings.plans.enforce ? settings.plans.limits[plan] : null,
  };
}

export type Plans = ReturnType<typeof createPlans>;
