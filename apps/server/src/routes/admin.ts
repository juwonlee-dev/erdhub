import { and, desc, eq, ilike, inArray, isNotNull, or, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { planSettings } from '../billing/plans.js';
import { salesOf } from '../billing/sales.js';
import { BillingError } from '../billing/subscriptions.js';
import {
  auditLog,
  diagrams,
  payments,
  planGrants,
  planLimitHits,
  REPORT_STATUSES,
  reports,
  sessions,
  teamMembers,
  teams,
  users,
} from '../db/schema.js';
import { isDiagramId } from '../diagrams/access.js';
import { invalid } from './diagrams.js';

const PAGE = 50;

const userQuery = z.object({
  q: z.string().trim().max(100).optional(),
  filter: z.enum(['all', 'suspended', 'admin']).default('all'),
  offset: z.coerce.number().int().min(0).default(0),
});
const suspendBody = z.object({ reason: z.string().trim().max(500).default('') }).strict();
const reportPatch = z.object({ status: z.enum(REPORT_STATUSES) }).strict();
const diagramPatch = z.object({ generalAccess: z.literal('RESTRICTED') }).strict();
const maintenanceBody = z
  .object({ on: z.boolean(), message: z.string().trim().max(500).default('') })
  .strict();

/** months: 몇 달 동안 줄지(null이면 무기한) */
const grantFields = {
  months: z.number().int().min(1).max(60).nullable(),
  note: z.string().trim().max(200).default(''),
};
const grantBody = z
  .object({ target: z.enum(['user', 'team']), id: z.uuid(), ...grantFields })
  .strict();
const grantAllBody = z.object(grantFields).strict();

const refundBody = z
  .object({ amount: z.number().int().min(1), reason: z.string().trim().min(1).max(200) })
  .strict();

const expiryOf = (months: number | null) =>
  months === null ? null : sql<Date>`now() + make_interval(months => ${months})`;

const notFound = (reply: FastifyReply, what: string) =>
  reply.code(404).send({ error: 'NOT_FOUND', message: `${what}을(를) 찾을 수 없습니다.` });

/**
 * 관리자(ADMIN_EMAILS): 통계, 사용자(기기·정지·ERD), 신고, 점검 모드. 바꾸는 일은 audit_log에 남긴다
 */
export async function adminRoutes(app: FastifyInstance) {
  const { db } = app.deps;

  /** 관리자가 아니면 404(관리자 화면이 있다는 것도 알리지 않는다) */
  function requireAdmin(req: FastifyRequest, reply: FastifyReply) {
    if (!req.user || !app.isAdmin(req.user)) {
      void reply.code(404).send({ error: 'NOT_FOUND', message: '페이지를 찾을 수 없습니다.' });
      return null;
    }
    return req.user;
  }

  const audit = (
    actorId: string,
    action: string,
    targetType: string,
    targetId: string,
    detail: Record<string, unknown> = {},
  ) => db.insert(auditLog).values({ actorId, action, targetType, targetId, detail });

  async function userById(id: string) {
    if (!isDiagramId(id)) return null;
    const [u] = await db.select().from(users).where(eq(users.id, id));
    return u ?? null;
  }

  // ───────── 통계 ─────────
  app.get('/api/admin/stats', async (req, reply) => {
    if (!requireAdmin(req, reply)) return;
    const [totals] = await db.execute<{
      users: number;
      suspended: number;
      teams: number;
      diagrams: number;
      public_diagrams: number;
      open_reports: number;
      active_users: number;
      doc_bytes: number;
    }>(sql`
      select
        (select count(*)::int from ${users}) as users,
        (select count(*)::int from ${users} where suspended_at is not null) as suspended,
        (select count(*)::int from ${teams}) as teams,
        (select count(*)::int from ${diagrams}) as diagrams,
        (select count(*)::int from ${diagrams} where general_access = 'PUBLIC') as public_diagrams,
        (select count(*)::int from ${reports} where status = 'OPEN') as open_reports,
        (select count(distinct user_id)::int from ${sessions}
          where last_seen_at > now() - interval '1 day') as active_users,
        (select coalesce(sum(doc_size), 0)::bigint::float8 from ${diagrams}) as doc_bytes`);
    // 최근 30일 날짜별 가입·ERD 생성(서버 시간대 기준 날짜)
    const daily = await db.execute<{ day: string; users: number; diagrams: number }>(sql`
      with days as (
        select generate_series(date_trunc('day', now() - interval '30 days'), date_trunc('day', now()), '1 day') as day
      )
      select to_char(days.day, 'YYYY-MM-DD') as day,
        (select count(*)::int from ${users} u where date_trunc('day', u.created_at) = days.day) as users,
        (select count(*)::int from ${diagrams} d where date_trunc('day', d.created_at) = days.day) as diagrams
      from days order by days.day`);
    const largest = await db
      .select({
        id: diagrams.id,
        name: diagrams.name,
        docSize: diagrams.docSize,
        entityCount: diagrams.entityCount,
        owner: users.name,
        ownerId: users.id,
      })
      .from(diagrams)
      .innerJoin(users, eq(users.id, diagrams.ownerId))
      .orderBy(desc(diagrams.docSize))
      .limit(5);
    const actor = sql<string | null>`(select name from ${users} where id = ${auditLog.actorId})`;
    const recent = await db
      .select({
        id: auditLog.id,
        action: auditLog.action,
        targetType: auditLog.targetType,
        targetId: auditLog.targetId,
        detail: auditLog.detail,
        createdAt: auditLog.createdAt,
        actor,
      })
      .from(auditLog)
      .orderBy(desc(auditLog.createdAt))
      .limit(20);
    const t = totals!;
    return {
      totals: {
        users: t.users,
        suspended: t.suspended,
        teams: t.teams,
        diagrams: t.diagrams,
        publicDiagrams: t.public_diagrams,
        openReports: t.open_reports,
        activeUsers: t.active_users,
        docBytes: Number(t.doc_bytes),
      },
      ops: await app.ops.status(),
      daily: [...daily],
      largest,
      audit: recent.map((a) => ({ ...a, createdAt: a.createdAt.toISOString() })),
    };
  });

  // ───────── 사용자 ─────────
  app.get('/api/admin/users', async (req, reply) => {
    if (!requireAdmin(req, reply)) return;
    const parsed = userQuery.safeParse(req.query);
    if (!parsed.success) return invalid(reply, parsed.error);
    const { q, filter, offset } = parsed.data;
    const like = q ? `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
    const admins = app.opts.adminEmails;
    const where = and(
      like
        ? or(
            ilike(users.name, like),
            ilike(users.email, like),
            ilike(users.publicId, like),
            // 메일에 적힌 주문번호로도 결제한 사람을 찾는다
            inArray(
              users.id,
              db.select({ id: payments.payerId }).from(payments).where(eq(payments.orderId, q!)),
            ),
          )
        : undefined,
      filter === 'suspended' ? isNotNull(users.suspendedAt) : undefined,
      filter === 'admin'
        ? admins.length
          ? sql`lower(${users.email}) in ${admins}`
          : sql`false`
        : undefined,
    );
    const rows = await db
      .select({
        id: users.id,
        publicId: users.publicId,
        name: users.name,
        email: users.email,
        avatarUrl: users.avatarUrl,
        createdAt: users.createdAt,
        lastLoginAt: users.lastLoginAt,
        suspendedAt: users.suspendedAt,
        lastSeenAt: sql<Date | null>`(select max(last_seen_at) from ${sessions} s where s.user_id = users.id)`,
        sessionCount: sql<number>`(select count(*)::int from ${sessions} s where s.user_id = users.id)`,
        diagramCount: sql<number>`(select count(*)::int from ${diagrams} d where d.owner_id = users.id)`,
      })
      .from(users)
      .where(where)
      .orderBy(desc(users.createdAt), desc(users.id))
      .limit(PAGE)
      .offset(offset);
    const [{ total } = { total: 0 }] = await db
      .select({ total: sql<number>`count(*)::int` })
      .from(users)
      .where(where);
    const iso = (d: Date | string | null) => (d ? new Date(d).toISOString() : null);
    const next = offset + rows.length;
    return {
      users: rows.map((u) => ({
        ...u,
        isAdmin: app.isAdmin(u),
        createdAt: u.createdAt.toISOString(),
        lastLoginAt: iso(u.lastLoginAt),
        suspendedAt: iso(u.suspendedAt),
        lastSeenAt: iso(u.lastSeenAt),
      })),
      total,
      nextOffset: next < total ? next : null,
    };
  });

  app.get<{ Params: { id: string } }>('/api/admin/users/:id', async (req, reply) => {
    if (!requireAdmin(req, reply)) return;
    const u = await userById(req.params.id);
    if (!u) return notFound(reply, '사용자');
    const devices = await db
      .select()
      .from(sessions)
      .where(eq(sessions.userId, u.id))
      .orderBy(desc(sessions.lastSeenAt));
    const owned = await db
      .select({
        id: diagrams.id,
        name: diagrams.name,
        generalAccess: diagrams.generalAccess,
        entityCount: diagrams.entityCount,
        viewCount: diagrams.viewCount,
        docSize: diagrams.docSize,
        updatedAt: diagrams.updatedAt,
      })
      .from(diagrams)
      .where(eq(diagrams.ownerId, u.id))
      .orderBy(desc(diagrams.updatedAt))
      .limit(500);
    const memberOf = await db
      .select({ id: teams.id, name: teams.name, role: teamMembers.role })
      .from(teamMembers)
      .innerJoin(teams, eq(teams.id, teamMembers.teamId))
      .where(and(eq(teamMembers.userId, u.id), eq(teamMembers.accepted, true)));
    const grants = await db
      .select()
      .from(planGrants)
      .where(
        or(
          eq(planGrants.userId, u.id),
          memberOf.length
            ? inArray(
                planGrants.teamId,
                memberOf.map((t) => t.id),
              )
            : undefined,
        ),
      );
    const grantView = (g: (typeof grants)[number] | undefined) =>
      g
        ? {
            id: g.id,
            expiresAt: g.expiresAt?.toISOString() ?? null,
            expired: g.expiresAt !== null && g.expiresAt.getTime() <= Date.now(),
            note: g.note,
          }
        : null;
    return {
      plan: await app.plans.ofUser(u.id),
      payments: await app.billing.paymentsOf(u.id),
      grant: grantView(grants.find((g) => g.userId === u.id)),
      user: {
        id: u.id,
        publicId: u.publicId,
        name: u.name,
        email: u.email,
        avatarUrl: u.avatarUrl,
        about: u.about,
        isAdmin: app.isAdmin(u),
        createdAt: u.createdAt.toISOString(),
        lastLoginAt: u.lastLoginAt?.toISOString() ?? null,
        suspendedAt: u.suspendedAt?.toISOString() ?? null,
        suspendReason: u.suspendReason,
      },
      devices: devices.map((s) => ({
        id: s.id,
        userAgent: s.userAgent,
        ip: s.ip,
        createdAt: s.createdAt.toISOString(),
        lastSeenAt: s.lastSeenAt.toISOString(),
        expiresAt: s.expiresAt.toISOString(),
        current: s.id === req.sessionId,
      })),
      diagrams: owned.map((d) => ({ ...d, updatedAt: d.updatedAt.toISOString() })),
      teams: memberOf.map((t) => ({
        ...t,
        grant: grantView(grants.find((g) => g.teamId === t.id)),
      })),
    };
  });

  /** 기기 하나 로그아웃 */
  app.delete<{ Params: { id: string; sid: string } }>(
    '/api/admin/users/:id/sessions/:sid',
    async (req, reply) => {
      const admin = requireAdmin(req, reply);
      if (!admin) return;
      const deleted = await db
        .delete(sessions)
        .where(and(eq(sessions.id, req.params.sid), eq(sessions.userId, req.params.id)))
        .returning({ id: sessions.id, userAgent: sessions.userAgent });
      if (!deleted.length) return notFound(reply, '기기');
      app.collab.disconnectUser(req.params.id);
      await audit(admin.id, 'session.revoke', 'user', req.params.id, {
        userAgent: deleted[0]!.userAgent,
      });
      return reply.code(204).send();
    },
  );

  /** 모든 기기 로그아웃 */
  app.delete<{ Params: { id: string } }>('/api/admin/users/:id/sessions', async (req, reply) => {
    const admin = requireAdmin(req, reply);
    if (!admin) return;
    const u = await userById(req.params.id);
    if (!u) return notFound(reply, '사용자');
    const deleted = await db
      .delete(sessions)
      .where(eq(sessions.userId, u.id))
      .returning({ id: sessions.id });
    app.collab.disconnectUser(u.id);
    await audit(admin.id, 'session.revokeAll', 'user', u.id, { count: deleted.length });
    return reply.code(204).send();
  });

  /** 정지: 모든 기기에서 로그아웃되고 다시 로그인할 수 없다. 관리자는 정지할 수 없다 */
  app.post<{ Params: { id: string } }>('/api/admin/users/:id/suspend', async (req, reply) => {
    const admin = requireAdmin(req, reply);
    if (!admin) return;
    const parsed = suspendBody.safeParse(req.body ?? {});
    if (!parsed.success) return invalid(reply, parsed.error);
    const u = await userById(req.params.id);
    if (!u) return notFound(reply, '사용자');
    if (app.isAdmin(u))
      return reply.code(400).send({ error: 'INVALID', message: '관리자는 정지할 수 없습니다.' });
    await db
      .update(users)
      .set({ suspendedAt: new Date(), suspendReason: parsed.data.reason })
      .where(eq(users.id, u.id));
    await db.delete(sessions).where(eq(sessions.userId, u.id));
    app.collab.disconnectUser(u.id);
    await app.billing.stopRenewal(u.id);
    await audit(admin.id, 'user.suspend', 'user', u.id, {
      name: u.name,
      reason: parsed.data.reason,
    });
    return reply.code(204).send();
  });

  app.delete<{ Params: { id: string } }>('/api/admin/users/:id/suspend', async (req, reply) => {
    const admin = requireAdmin(req, reply);
    if (!admin) return;
    const u = await userById(req.params.id);
    if (!u) return notFound(reply, '사용자');
    await db.update(users).set({ suspendedAt: null, suspendReason: '' }).where(eq(users.id, u.id));
    await audit(admin.id, 'user.unsuspend', 'user', u.id, { name: u.name });
    return reply.code(204).send();
  });

  // ───────── ERD ─────────
  async function diagramById(id: string) {
    if (!isDiagramId(id)) return null;
    const [d] = await db.select().from(diagrams).where(eq(diagrams.id, id));
    return d ?? null;
  }

  /** 공개 중지(제한됨으로) */
  app.patch<{ Params: { id: string } }>('/api/admin/diagrams/:id', async (req, reply) => {
    const admin = requireAdmin(req, reply);
    if (!admin) return;
    const parsed = diagramPatch.safeParse(req.body ?? {});
    if (!parsed.success) return invalid(reply, parsed.error);
    const d = await diagramById(req.params.id);
    if (!d) return notFound(reply, 'ERD');
    await db.update(diagrams).set({ generalAccess: 'RESTRICTED' }).where(eq(diagrams.id, d.id));
    app.collab.reconnect(d.id);
    await audit(admin.id, 'diagram.unpublish', 'diagram', d.id, { name: d.name });
    return reply.code(204).send();
  });

  app.delete<{ Params: { id: string } }>('/api/admin/diagrams/:id', async (req, reply) => {
    const admin = requireAdmin(req, reply);
    if (!admin) return;
    const d = await diagramById(req.params.id);
    if (!d) return notFound(reply, 'ERD');
    app.collab.drop(d.id);
    await db.delete(diagrams).where(eq(diagrams.id, d.id));
    await audit(admin.id, 'diagram.delete', 'diagram', d.id, {
      name: d.name,
      ownerId: d.ownerId,
    });
    return reply.code(204).send();
  });

  // ───────── 신고 ─────────
  app.get<{ Querystring: { status?: string } }>('/api/admin/reports', async (req, reply) => {
    if (!requireAdmin(req, reply)) return;
    const status = (REPORT_STATUSES as readonly string[]).includes(req.query.status ?? '')
      ? (req.query.status as (typeof REPORT_STATUSES)[number])
      : 'OPEN';
    const reporter = sql<
      string | null
    >`(select name from ${users} where id = ${reports.reporterId})`;
    const rows = await db
      .select({
        id: reports.id,
        reason: reports.reason,
        detail: reports.detail,
        status: reports.status,
        createdAt: reports.createdAt,
        resolvedAt: reports.resolvedAt,
        reporter,
        diagram: {
          id: diagrams.id,
          name: diagrams.name,
          generalAccess: diagrams.generalAccess,
        },
        owner: { id: users.id, name: users.name, publicId: users.publicId },
      })
      .from(reports)
      .innerJoin(diagrams, eq(diagrams.id, reports.diagramId))
      .innerJoin(users, eq(users.id, diagrams.ownerId))
      .where(eq(reports.status, status))
      .orderBy(desc(reports.createdAt))
      .limit(200);
    return {
      reports: rows.map((r) => ({
        ...r,
        createdAt: r.createdAt.toISOString(),
        resolvedAt: r.resolvedAt?.toISOString() ?? null,
      })),
    };
  });

  app.patch<{ Params: { id: string } }>('/api/admin/reports/:id', async (req, reply) => {
    const admin = requireAdmin(req, reply);
    if (!admin) return;
    const parsed = reportPatch.safeParse(req.body ?? {});
    if (!parsed.success) return invalid(reply, parsed.error);
    if (!isDiagramId(req.params.id)) return notFound(reply, '신고');
    const done = parsed.data.status !== 'OPEN';
    const updated = await db
      .update(reports)
      .set({
        status: parsed.data.status,
        resolvedBy: done ? admin.id : null,
        resolvedAt: done ? new Date() : null,
      })
      .where(eq(reports.id, req.params.id))
      .returning({ id: reports.id, diagramId: reports.diagramId });
    if (!updated.length) return notFound(reply, '신고');
    await audit(admin.id, `report.${parsed.data.status.toLowerCase()}`, 'report', req.params.id, {
      diagramId: updated[0]!.diagramId,
    });
    return reply.code(204).send();
  });

  // ───────── 요금제 ─────────
  app.get('/api/admin/plans', async (req, reply) => {
    if (!requireAdmin(req, reply)) return;
    const grants = await db
      .select({
        id: planGrants.id,
        plan: planGrants.plan,
        expiresAt: planGrants.expiresAt,
        note: planGrants.note,
        createdAt: planGrants.createdAt,
        userId: planGrants.userId,
        userName: users.name,
        teamId: planGrants.teamId,
        teamName: teams.name,
      })
      .from(planGrants)
      .leftJoin(users, eq(users.id, planGrants.userId))
      .leftJoin(teams, eq(teams.id, planGrants.teamId))
      .orderBy(desc(planGrants.createdAt))
      .limit(500);
    const hits = await db
      .select({
        plan: planLimitHits.plan,
        limitKey: planLimitHits.limitKey,
        hits: sql<number>`sum(${planLimitHits.hits})::int`,
      })
      .from(planLimitHits)
      .where(sql`${planLimitHits.day} > current_date - 30`)
      .groupBy(planLimitHits.plan, planLimitHits.limitKey);
    return {
      ...app.settings.plans,
      grants: grants.map((g) => ({
        ...g,
        expiresAt: g.expiresAt?.toISOString() ?? null,
        expired: g.expiresAt !== null && g.expiresAt.getTime() <= Date.now(),
        createdAt: g.createdAt.toISOString(),
      })),
      hits,
    };
  });

  app.put('/api/admin/plans', async (req, reply) => {
    const admin = requireAdmin(req, reply);
    if (!admin) return;
    const parsed = planSettings.safeParse(req.body ?? {});
    if (!parsed.success) return invalid(reply, parsed.error);
    const before = app.settings.plans;
    await app.settings.setPlans(parsed.data, admin.id);
    await audit(admin.id, 'plan.settings', 'service', '-', { before, after: parsed.data });
    return parsed.data;
  });

  /** 요금제 부여: 사람에게는 Pro, 팀에는 Team. 이미 있으면 기간을 지금부터 새로 정한다 */
  app.put('/api/admin/grants', async (req, reply) => {
    const admin = requireAdmin(req, reply);
    if (!admin) return;
    const parsed = grantBody.safeParse(req.body ?? {});
    if (!parsed.success) return invalid(reply, parsed.error);
    const { target, id, months, note } = parsed.data;
    const isUser = target === 'user';
    const found = isUser
      ? await userById(id)
      : (await db.select().from(teams).where(eq(teams.id, id)))[0];
    if (!found) return notFound(reply, isUser ? '사용자' : '팀');
    const fields = {
      expiresAt: expiryOf(months),
      note,
      grantedBy: admin.id,
      createdAt: sql`now()`,
    };
    await db
      .insert(planGrants)
      .values({
        ...(isUser ? { userId: id, plan: 'PRO' } : { teamId: id, plan: 'TEAM' }),
        ...fields,
      })
      .onConflictDoUpdate({
        target: isUser ? planGrants.userId : planGrants.teamId,
        set: fields,
      });
    await audit(admin.id, 'plan.grant', target, id, { name: found.name, months, note });
    return reply.code(204).send();
  });

  /** 지금 가입한 모든 사람에게 Pro 부여. 이미 유효한 부여가 있는 사람은 그대로 둔다 */
  app.post('/api/admin/grants/everyone', async (req, reply) => {
    const admin = requireAdmin(req, reply);
    if (!admin) return;
    const parsed = grantAllBody.safeParse(req.body ?? {});
    if (!parsed.success) return invalid(reply, parsed.error);
    const { months, note } = parsed.data;
    const rows = await db.execute(sql`
      insert into ${planGrants} (user_id, plan, expires_at, note, granted_by)
      select id, 'PRO', ${expiryOf(months)}, ${note}, ${admin.id} from ${users}
      on conflict (user_id) do update
        set expires_at = excluded.expires_at, note = excluded.note,
          granted_by = excluded.granted_by, created_at = now()
        where plan_grants.expires_at <= now()
      returning id`);
    await audit(admin.id, 'plan.grantAll', 'service', '-', { count: rows.length, months, note });
    return { count: rows.length };
  });

  app.delete<{ Params: { id: string } }>('/api/admin/grants/:id', async (req, reply) => {
    const admin = requireAdmin(req, reply);
    if (!admin) return;
    const [g] = isDiagramId(req.params.id)
      ? await db.delete(planGrants).where(eq(planGrants.id, req.params.id)).returning()
      : [];
    if (!g) return notFound(reply, '부여한 요금제');
    await audit(admin.id, 'plan.revoke', g.userId ? 'user' : 'team', (g.userId ?? g.teamId)!, {
      plan: g.plan,
    });
    return reply.code(204).send();
  });

  app.get('/api/admin/sales', async (req, reply) => {
    if (!requireAdmin(req, reply)) return;
    return salesOf(db, app.deps.clock?.() ?? new Date());
  });

  /** 환불(전액 또는 일부). 구독은 그대로 두므로 끝내려면 따로 정지하거나 이용자가 해지한다 */
  app.post<{ Params: { id: string } }>('/api/admin/payments/:id/refund', async (req, reply) => {
    const admin = requireAdmin(req, reply);
    if (!admin) return;
    const parsed = refundBody.safeParse(req.body ?? {});
    if (!parsed.success) return invalid(reply, parsed.error);
    if (!isDiagramId(req.params.id)) return notFound(reply, '결제');
    const { amount, reason } = parsed.data;
    try {
      const result = await app.billing.refund(req.params.id, amount, reason, admin.id);
      await audit(admin.id, 'payment.refund', 'payment', req.params.id, { amount, reason, result });
      return { result };
    } catch (e) {
      if (!(e instanceof BillingError)) throw e;
      return reply.code(e.status).send({ error: e.code, message: e.message });
    }
  });

  // ───────── 점검 모드 ─────────
  app.put('/api/admin/maintenance', async (req, reply) => {
    const admin = requireAdmin(req, reply);
    if (!admin) return;
    const parsed = maintenanceBody.safeParse(req.body ?? {});
    if (!parsed.success) return invalid(reply, parsed.error);
    await app.settings.setMaintenance(parsed.data, admin.id);
    if (parsed.data.on) app.collab.disconnectNonAdmins();
    await audit(admin.id, parsed.data.on ? 'maintenance.on' : 'maintenance.off', 'service', '-', {
      message: parsed.data.message,
    });
    return { maintenance: app.settings.maintenance };
  });
}
