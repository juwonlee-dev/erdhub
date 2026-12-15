import { and, asc, eq, inArray, or, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import {
  diagrams,
  diagramThumbnails,
  teamMembers,
  teams,
  users,
  type TeamRole,
} from '../db/schema.js';
import { isDiagramId } from '../diagrams/access.js';
import { notify, signal } from '../notifications/notify.js';
import { asPublicId, isEmail, requireUser } from './util.js';

/** 팀 홈페이지 주소: 비우거나 http(s)만. 스킴이 없으면 https:// 를 붙인다 */
const teamUrl = z
  .string()
  .trim()
  .max(300)
  .transform((v, ctx) => {
    if (!v) return '';
    const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(v) ? v : `https://${v}`;
    try {
      const u = new URL(withScheme);
      if (u.protocol === 'http:' || u.protocol === 'https:') return u.toString();
    } catch {
      // 아래에서 알린다
    }
    ctx.addIssue({ code: 'custom', message: 'http(s) 주소만 넣을 수 있습니다.' });
    return z.NEVER;
  });

const teamFields = {
  name: z.string().trim().min(1, '팀 이름을 입력하세요').max(50, '50자까지 입력할 수 있습니다'),
  description: z.string().trim().max(500),
  url: teamUrl,
};
const createBody = z
  .object({
    ...teamFields,
    description: teamFields.description.default(''),
    url: teamUrl.default(''),
    /** 처음부터 초대할 사람(공개 ID) */
    members: z.array(z.string().trim().toLowerCase().min(1)).max(50).default([]),
  })
  .strict();
const patchBody = z.object(teamFields).partial().strict();
/** user: 공개 ID 또는 가입한 이메일 */
const inviteBody = z.object({ user: z.string().trim().toLowerCase().min(1).max(254) }).strict();

const roleBody = z.object({ role: z.enum(['OWNER', 'ADMIN', 'MEMBER']) }).strict();

function invalid(reply: FastifyReply, err: z.ZodError) {
  const issue = err.issues[0]!;
  return reply
    .code(400)
    .send({ error: 'INVALID', message: issue.message, field: issue.path[0] ?? null });
}

/** 한 사람이 소유할 수 있는 팀 수 */
export const MAX_TEAMS_PER_USER = 50;

const isAdmin = (r: TeamRole | undefined) => r === 'OWNER' || r === 'ADMIN';

export async function teamRoutes(app: FastifyInstance) {
  const { db } = app.deps;

  const memberCols = {
    userId: teamMembers.userId,
    role: teamMembers.role,
    accepted: teamMembers.accepted,
    publicId: users.publicId,
    name: users.name,
    avatarUrl: users.avatarUrl,
  };

  /** 공개 ID·이메일 목록 → (입력값 → 사용자 id). 못 찾은 것은 빠진다 */
  async function findUsers(keys: string[]) {
    const emails = keys.filter(isEmail);
    const ids = keys.filter((k) => !isEmail(k)).map(asPublicId);
    const rows =
      keys.length === 0
        ? []
        : await db
            .select({ id: users.id, publicId: users.publicId, email: users.email })
            .from(users)
            .where(
              or(
                ids.length ? inArray(users.publicId, ids) : undefined,
                emails.length ? inArray(sql`lower(${users.email})`, emails) : undefined,
              ),
            );
    const out = new Map<string, string>();
    for (const k of keys) {
      const u = rows.find((r) =>
        isEmail(k) ? r.email.toLowerCase() === k : r.publicId === asPublicId(k),
      );
      if (u) out.set(k, u.id);
    }
    return out;
  }

  async function membersOf(teamId: string) {
    return db
      .select(memberCols)
      .from(teamMembers)
      .innerJoin(users, eq(users.id, teamMembers.userId))
      .where(eq(teamMembers.teamId, teamId))
      .orderBy(asc(teamMembers.createdAt));
  }

  /** 팀과 내 멤버 정보. 없거나 관계없는 팀이면 404를 보내고 null */
  async function load(reply: FastifyReply, teamId: string, meId: string) {
    const notFound = () =>
      void reply.code(404).send({ error: 'NOT_FOUND', message: '팀을 찾을 수 없습니다.' });
    if (!isDiagramId(teamId)) return (notFound(), null);
    const [row] = await db
      .select({ team: teams, role: teamMembers.role, accepted: teamMembers.accepted })
      .from(teams)
      .innerJoin(teamMembers, and(eq(teamMembers.teamId, teams.id), eq(teamMembers.userId, meId)))
      .where(eq(teams.id, teamId));
    if (!row) return (notFound(), null);
    return row;
  }

  /** 소유한 팀 중 Team 요금제가 아닌 것 */
  async function unpaidTeams(userId: string) {
    const owned = await db
      .select({ teamId: teamMembers.teamId })
      .from(teamMembers)
      .where(and(eq(teamMembers.userId, userId), eq(teamMembers.role, 'OWNER')));
    const plans = await Promise.all(owned.map((t) => app.plans.ofTeam(t.teamId)));
    return plans.filter((p) => p !== 'TEAM').length;
  }

  const forbidden = (reply: FastifyReply, message = '팀 관리자만 할 수 있습니다.') =>
    reply.code(403).send({ error: 'FORBIDDEN', message });

  /** 팀 ERD에 열린 연결을 새 권한으로 다시 붙인다 */
  async function reconnectTeam(teamId: string) {
    const rows = await db
      .select({ id: diagrams.id })
      .from(diagrams)
      .where(eq(diagrams.teamId, teamId));
    for (const r of rows) app.collab.reconnect(r.id);
  }

  async function invite(
    teamId: string,
    teamName: string,
    actor: { id: string; name: string },
    userIds: string[],
  ) {
    if (!userIds.length) return;
    await db
      .insert(teamMembers)
      .values(
        userIds.map((userId) => ({ teamId, userId, role: 'MEMBER' as const, invitedBy: actor.id })),
      )
      .onConflictDoNothing();
    await notify(
      db,
      userIds.map((userId) => ({
        userId,
        kind: 'TEAM_INVITE' as const,
        actorId: actor.id,
        teamId,
        message: `${actor.name}님이 ${teamName} 팀에 초대했습니다.`,
        link: `/team/${teamId}`,
      })),
    );
  }

  /** 내 팀(수락한 것)과 받은 초대 */
  app.get('/api/teams', async (req, reply) => {
    const me = requireUser(req, reply);
    if (!me) return;
    const rows = await db
      .select({
        team: teams,
        role: teamMembers.role,
        accepted: teamMembers.accepted,
        memberCount: sql<number>`(select count(*)::int from ${teamMembers} m
          where m.team_id = ${teams.id} and m.accepted)`,
      })
      .from(teamMembers)
      .innerJoin(teams, eq(teams.id, teamMembers.teamId))
      .where(eq(teamMembers.userId, me.id))
      .orderBy(asc(teams.name));
    const view = (r: (typeof rows)[number]) => ({
      id: r.team.id,
      name: r.team.name,
      description: r.team.description,
      url: r.team.url,
      role: r.role,
      memberCount: r.memberCount,
    });
    return {
      teams: rows.filter((r) => r.accepted).map(view),
      invites: rows.filter((r) => !r.accepted).map(view),
    };
  });

  app.post('/api/teams', { config: { idempotent: true } }, async (req, reply) => {
    const me = requireUser(req, reply);
    if (!me) return;
    const parsed = createBody.safeParse(req.body ?? {});
    if (!parsed.success) return invalid(reply, parsed.error);
    const { members, ...fields } = parsed.data;
    const [{ owned } = { owned: 0 }] = await db
      .select({ owned: sql<number>`count(*)::int` })
      .from(teamMembers)
      .where(and(eq(teamMembers.userId, me.id), eq(teamMembers.role, 'OWNER')));
    if (owned >= MAX_TEAMS_PER_USER) {
      return reply.code(403).send({
        error: 'QUOTA',
        message: `팀은 한 사람당 ${MAX_TEAMS_PER_USER}개까지 만들 수 있습니다.`,
      });
    }
    const plan = await app.plans.ofUser(me.id);
    const denied = await app.plans.check(plan, 'teams', await unpaidTeams(me.id));
    if (denied) return reply.code(403).send(denied);
    const found = await findUsers(members);
    const invitees = [...new Set(found.values())].map((id) => ({ id }));
    const missing = members.filter((m) => !found.has(m));
    if (missing.length) {
      return reply.code(404).send({
        error: 'USER_NOT_FOUND',
        message: `사용자를 찾을 수 없습니다: ${missing.join(', ')}`,
        field: 'members',
      });
    }
    // 새 팀은 아직 Team이 아니므로 소유자 본인의 요금제로 본다(초대 + 소유자 1명)
    const invited = invitees.filter((u) => u.id !== me.id).length;
    if (invited) {
      const tooMany = await app.plans.check(
        await app.plans.ofUserAlone(me.id),
        'teamMembers',
        invited,
      );
      if (tooMany) return reply.code(403).send({ ...tooMany, field: 'members' });
    }
    const team = await db.transaction(async (tx) => {
      const [t] = await tx.insert(teams).values(fields).returning();
      await tx
        .insert(teamMembers)
        .values({ teamId: t!.id, userId: me.id, role: 'OWNER', accepted: true });
      return t!;
    });
    await invite(
      team.id,
      team.name,
      me,
      invitees.map((u) => u.id).filter((id) => id !== me.id),
    );
    return reply.code(201).send({ team: { ...team, createdAt: team.createdAt.toISOString() } });
  });

  /** 팀 정보·팀원. 초대받은 사람도 볼 수 있다(수락 전 확인용) */
  app.get<{ Params: { id: string } }>('/api/teams/:id', async (req, reply) => {
    const me = requireUser(req, reply);
    if (!me) return;
    const r = await load(reply, req.params.id, me.id);
    if (!r) return;
    const members = await membersOf(r.team.id);
    return {
      team: {
        id: r.team.id,
        name: r.team.name,
        description: r.team.description,
        url: r.team.url,
        createdAt: r.team.createdAt.toISOString(),
      },
      myRole: r.role,
      accepted: r.accepted,
      members: r.accepted ? members : members.filter((m) => m.accepted),
    };
  });

  app.patch<{ Params: { id: string } }>('/api/teams/:id', async (req, reply) => {
    const me = requireUser(req, reply);
    if (!me) return;
    const parsed = patchBody.safeParse(req.body ?? {});
    if (!parsed.success) return invalid(reply, parsed.error);
    const r = await load(reply, req.params.id, me.id);
    if (!r) return;
    if (!r.accepted || !isAdmin(r.role)) return forbidden(reply);
    const [t] = await db.update(teams).set(parsed.data).where(eq(teams.id, r.team.id)).returning();
    return { team: { ...t!, createdAt: t!.createdAt.toISOString() } };
  });

  /** 팀 삭제(소유자만). 팀 ERD는 각 작성자의 개인 ERD로 돌아간다 */
  app.delete<{ Params: { id: string } }>('/api/teams/:id', async (req, reply) => {
    const me = requireUser(req, reply);
    if (!me) return;
    const r = await load(reply, req.params.id, me.id);
    if (!r) return;
    if (r.role !== 'OWNER') return forbidden(reply, '팀 소유자만 삭제할 수 있습니다.');
    const blocked = await app.billing.mustCancelFirst({ teamId: r.team.id });
    if (blocked) return reply.code(409).send({ error: 'SUBSCRIBED', message: blocked });
    await app.billing.endAll({ teamId: r.team.id });
    const members = await membersOf(r.team.id);
    const affected = await db
      .select({ id: diagrams.id })
      .from(diagrams)
      .where(eq(diagrams.teamId, r.team.id));
    await db.delete(teams).where(eq(teams.id, r.team.id));
    for (const d of affected) app.collab.reconnect(d.id);
    await notify(
      db,
      members
        .filter((m) => m.accepted)
        .map((m) => ({
          userId: m.userId,
          kind: 'TEAM_DELETED' as const,
          actorId: me.id,
          message: `${me.name}님이 ${r.team.name} 팀을 삭제했습니다.`,
        })),
    );
    return reply.code(204).send();
  });

  /** 초대(관리자). 이미 팀원이거나 초대 중이면 그대로 */
  app.post<{ Params: { id: string } }>('/api/teams/:id/members', async (req, reply) => {
    const me = requireUser(req, reply);
    if (!me) return;
    const parsed = inviteBody.safeParse(req.body ?? {});
    if (!parsed.success) return invalid(reply, parsed.error);
    const r = await load(reply, req.params.id, me.id);
    if (!r) return;
    if (!r.accepted || !isAdmin(r.role)) return forbidden(reply);
    const targetId = (await findUsers([parsed.data.user])).get(parsed.data.user);
    if (!targetId) {
      return reply.code(404).send({
        error: 'USER_NOT_FOUND',
        message: isEmail(parsed.data.user)
          ? '그 이메일로 가입한 사용자가 없습니다.'
          : '사용자를 찾을 수 없습니다.',
        field: 'user',
      });
    }
    const target = { id: targetId };
    const [already] = await db
      .select({ accepted: teamMembers.accepted })
      .from(teamMembers)
      .where(and(eq(teamMembers.teamId, r.team.id), eq(teamMembers.userId, target.id)));
    if (already) {
      return reply.code(409).send({
        error: 'CONFLICT',
        message: already.accepted ? '이미 팀원입니다.' : '이미 초대했습니다.',
        field: 'user',
      });
    }
    const denied = await app.plans.check(
      await app.plans.ofTeam(r.team.id),
      'teamMembers',
      await db.$count(teamMembers, eq(teamMembers.teamId, r.team.id)),
      r.role === 'OWNER',
    );
    if (denied) return reply.code(403).send({ ...denied, field: 'user' });
    const full = await app.billing.seatsFull(r.team.id);
    if (full) return reply.code(403).send({ error: 'SEATS_FULL', message: full, field: 'user' });
    await invite(r.team.id, r.team.name, me, [target.id]);
    return { members: await membersOf(r.team.id) };
  });

  /** 역할 변경(관리자). OWNER로 바꾸면 소유권 이전(소유자만, 기존 소유자는 관리자로) */
  app.patch<{ Params: { id: string; userId: string } }>(
    '/api/teams/:id/members/:userId',
    async (req, reply) => {
      const me = requireUser(req, reply);
      if (!me) return;
      const parsed = roleBody.safeParse(req.body ?? {});
      if (!parsed.success) return invalid(reply, parsed.error);
      const r = await load(reply, req.params.id, me.id);
      if (!r) return;
      if (!r.accepted || !isAdmin(r.role)) return forbidden(reply);
      const members = await membersOf(r.team.id);
      const target = members.find((m) => m.userId === req.params.userId && m.accepted);
      if (!target) {
        return reply.code(404).send({ error: 'NOT_FOUND', message: '팀원을 찾을 수 없습니다.' });
      }
      if (target.role === 'OWNER') return forbidden(reply, '소유자의 역할은 바꿀 수 없습니다.');
      const role = parsed.data.role;
      if (role === 'OWNER') {
        if (r.role !== 'OWNER') return forbidden(reply, '소유자만 소유권을 넘길 수 있습니다.');
        const blocked = await app.billing.mustCancelFirst({ teamId: r.team.id });
        if (blocked) return reply.code(409).send({ error: 'SUBSCRIBED', message: blocked });
        await db.transaction(async (tx) => {
          await tx
            .update(teamMembers)
            .set({ role: 'ADMIN' })
            .where(and(eq(teamMembers.teamId, r.team.id), eq(teamMembers.userId, me.id)));
          await tx
            .update(teamMembers)
            .set({ role: 'OWNER' })
            .where(and(eq(teamMembers.teamId, r.team.id), eq(teamMembers.userId, target.userId)));
        });
      } else {
        // 관리자끼리는 소유자만 바꿀 수 있다
        if (target.role === 'ADMIN' && r.role !== 'OWNER') return forbidden(reply);
        await db
          .update(teamMembers)
          .set({ role })
          .where(and(eq(teamMembers.teamId, r.team.id), eq(teamMembers.userId, target.userId)));
      }
      await reconnectTeam(r.team.id);
      return { members: await membersOf(r.team.id) };
    },
  );

  /** 내보내기(관리자) 또는 나가기(본인). 초대 취소도 같은 요청. 소유자는 나갈 수 없다 */
  app.delete<{ Params: { id: string; userId: string } }>(
    '/api/teams/:id/members/:userId',
    async (req, reply) => {
      const me = requireUser(req, reply);
      if (!me) return;
      const r = await load(reply, req.params.id, me.id);
      if (!r) return;
      const self = req.params.userId === me.id;
      const members = await membersOf(r.team.id);
      const target = members.find((m) => m.userId === req.params.userId);
      if (!target) return reply.code(204).send();
      if (target.role === 'OWNER') {
        return forbidden(reply, '소유자는 나갈 수 없습니다. 먼저 소유권을 넘기세요.');
      }
      if (!self) {
        if (!r.accepted || !isAdmin(r.role)) return forbidden(reply);
        if (target.role === 'ADMIN' && r.role !== 'OWNER') return forbidden(reply);
      }
      await db
        .delete(teamMembers)
        .where(and(eq(teamMembers.teamId, r.team.id), eq(teamMembers.userId, target.userId)));
      await reconnectTeam(r.team.id);
      // 열린 팀 화면(초대 취소된 사람의 "받은 초대", 팀원 목록)을 바로 새로
      signal(members.map((m) => m.userId));
      if (target.accepted) {
        const owner = members.find((m) => m.role === 'OWNER')!;
        await notify(db, [
          self
            ? {
                userId: owner.userId,
                kind: 'TEAM_LEFT',
                actorId: me.id,
                teamId: r.team.id,
                message: `${me.name}님이 ${r.team.name} 팀을 나갔습니다.`,
                link: `/team/${r.team.id}`,
              }
            : {
                userId: target.userId,
                kind: 'TEAM_REMOVED',
                actorId: me.id,
                teamId: r.team.id,
                message: `${r.team.name} 팀에서 내보내졌습니다.`,
              },
        ]);
      }
      return reply.code(204).send();
    },
  );

  /** 초대 수락·거절 */
  app.post<{ Params: { id: string }; Body: { accept?: unknown } }>(
    '/api/teams/:id/respond',
    async (req, reply) => {
      const me = requireUser(req, reply);
      if (!me) return;
      const parsed = z
        .object({ accept: z.boolean() })
        .strict()
        .safeParse(req.body ?? {});
      if (!parsed.success) return invalid(reply, parsed.error);
      const r = await load(reply, req.params.id, me.id);
      if (!r) return;
      if (r.accepted)
        return reply.code(409).send({ error: 'CONFLICT', message: '이미 팀원입니다.' });
      const where = and(eq(teamMembers.teamId, r.team.id), eq(teamMembers.userId, me.id));
      if (parsed.data.accept) {
        await db.update(teamMembers).set({ accepted: true }).where(where);
        await app.billing.joinedTeam(me.id, r.team.id);
        await reconnectTeam(r.team.id);
      } else {
        const [row] = await db.delete(teamMembers).where(where).returning();
        if (row?.invitedBy) {
          await notify(db, [
            {
              userId: row.invitedBy,
              kind: 'TEAM_DECLINED',
              actorId: me.id,
              teamId: r.team.id,
              message: `${me.name}님이 ${r.team.name} 팀 초대를 거절했습니다.`,
              link: `/team/${r.team.id}`,
            },
          ]);
        }
      }
      // 내 다른 화면(알림·받은 초대)과 팀원들의 팀 화면(초대 중 → 팀원)을 바로 새로
      signal([me.id, ...(await membersOf(r.team.id)).map((m) => m.userId)]);
      return reply.code(204).send();
    },
  );

  /** 팀 ERD 목록(팀원) */
  app.get<{ Params: { id: string } }>('/api/teams/:id/diagrams', async (req, reply) => {
    const me = requireUser(req, reply);
    if (!me) return;
    const r = await load(reply, req.params.id, me.id);
    if (!r) return;
    if (!r.accepted) return forbidden(reply, '팀원만 볼 수 있습니다.');
    const rows = await db
      .select({
        id: diagrams.id,
        name: diagrams.name,
        description: diagrams.description,
        entityCount: diagrams.entityCount,
        updatedAt: diagrams.updatedAt,
        tags: diagrams.tags,
        ownerId: diagrams.ownerId,
        ownerName: users.name,
        ownerAvatarUrl: users.avatarUrl,
        teamRole: diagrams.teamRole,
        thumbnailAt: diagramThumbnails.updatedAt,
      })
      .from(diagrams)
      .innerJoin(users, eq(users.id, diagrams.ownerId))
      .leftJoin(diagramThumbnails, eq(diagramThumbnails.diagramId, diagrams.id))
      .where(eq(diagrams.teamId, r.team.id))
      .orderBy(sql`${diagrams.updatedAt} desc`)
      .limit(500);
    return {
      diagrams: rows.map((d) => ({
        ...d,
        updatedAt: d.updatedAt.toISOString(),
        thumbnailAt: d.thumbnailAt?.toISOString() ?? null,
      })),
    };
  });
}
