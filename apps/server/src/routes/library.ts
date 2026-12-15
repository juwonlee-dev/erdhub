import { and, desc, eq, isNull, sql, type SQL } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { diagrams, diagramThumbnails, REPORT_REASONS, reports, users } from '../db/schema.js';
import { accessOf } from '../diagrams/access.js';
import { invalid, textMatch } from './diagrams.js';
import { requireUser } from './util.js';

const PAGE = 24;

const libraryQuery = z.object({
  q: z.string().trim().max(100).optional(),
  tag: z.string().trim().max(50).optional(),
  sort: z.enum(['popular', 'recent']).default('popular'),
  offset: z.coerce.number().int().min(0).max(10_000).default(0),
});

const reportBody = z
  .object({
    reason: z.enum(REPORT_REASONS),
    detail: z.string().trim().max(1000).default(''),
  })
  .strict();

/** 라이브러리(공개 ERD), 사용자 공개 ERD, 신고 */
export async function libraryRoutes(app: FastifyInstance) {
  const { db } = app.deps;

  const cols = {
    id: diagrams.id,
    name: diagrams.name,
    description: diagrams.description,
    tags: diagrams.tags,
    entityCount: diagrams.entityCount,
    viewCount: diagrams.viewCount,
    createdAt: diagrams.createdAt,
    updatedAt: diagrams.updatedAt,
    thumbAt: diagramThumbnails.updatedAt,
    publicId: users.publicId,
    ownerName: users.name,
    avatarUrl: users.avatarUrl,
  };
  /** 공개 ERD 목록(정지된 사용자의 것은 빼고) */
  async function list(where: SQL | undefined, sort: 'popular' | 'recent', offset: number) {
    const cond = and(eq(diagrams.generalAccess, 'PUBLIC'), isNull(users.suspendedAt), where);
    const rows = await db
      .select(cols)
      .from(diagrams)
      .innerJoin(users, eq(users.id, diagrams.ownerId))
      .leftJoin(diagramThumbnails, eq(diagramThumbnails.diagramId, diagrams.id))
      .where(cond)
      .orderBy(
        ...(sort === 'popular'
          ? [desc(diagrams.viewCount), desc(diagrams.updatedAt)]
          : [desc(diagrams.updatedAt)]),
        desc(diagrams.id),
      )
      .limit(PAGE)
      .offset(offset);
    const [{ total } = { total: 0 }] = await db
      .select({ total: sql<number>`count(*)::int` })
      .from(diagrams)
      .innerJoin(users, eq(users.id, diagrams.ownerId))
      .where(cond);
    const next = offset + rows.length;
    const items = rows.map((r) => ({
      id: r.id,
      name: r.name,
      description: r.description,
      tags: r.tags,
      entityCount: r.entityCount,
      viewCount: r.viewCount,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
      thumbnailAt: r.thumbAt?.toISOString() ?? null,
      owner: { publicId: r.publicId, name: r.ownerName, avatarUrl: r.avatarUrl },
    }));
    return { items, total, nextOffset: next < total ? next : null };
  }

  app.get('/api/library', async (req, reply) => {
    const parsed = libraryQuery.safeParse(req.query);
    if (!parsed.success) return invalid(reply, parsed.error);
    const { q, tag, sort, offset } = parsed.data;
    return list(
      and(q ? textMatch(q) : undefined, tag ? sql`${tag} = any(${diagrams.tags})` : undefined),
      sort,
      offset,
    );
  });

  /** 공개 ERD에 많이 쓰인 태그 */
  app.get('/api/library/tags', async () => {
    const rows = await db.execute<{ tag: string; count: number }>(sql`
      select tag, count(*)::int as count
      from ${diagrams} d join ${users} u on u.id = d.owner_id,
        unnest(d.tags) as tag
      where d.general_access = 'PUBLIC' and u.suspended_at is null and tag <> ''
      group by tag order by count desc, tag limit 20`);
    return { tags: [...rows] };
  });

  app.get<{ Params: { publicId: string }; Querystring: { offset?: string } }>(
    '/api/users/:publicId/diagrams',
    async (req) => {
      const offset = Math.max(0, Math.min(10_000, Number(req.query.offset) || 0));
      return list(eq(users.publicId, req.params.publicId.toLowerCase()), 'recent', offset);
    },
  );

  /** 신고: 볼 수 있는 남의 ERD만. 같은 사람이 처리 전에 또 신고하면 409 */
  app.post<{ Params: { id: string } }>(
    '/api/diagrams/:id/reports',
    { config: { rateLimit: { max: 10, timeWindow: 60 * 60 * 1000 } } },
    async (req, reply) => {
      const me = requireUser(req, reply);
      if (!me) return;
      const parsed = reportBody.safeParse(req.body ?? {});
      if (!parsed.success) return invalid(reply, parsed.error);
      const access = await accessOf(db, req.params.id, me.id);
      if (!access?.role)
        return reply.code(404).send({ error: 'NOT_FOUND', message: 'ERD를 찾을 수 없습니다.' });
      if (access.diagram.ownerId === me.id)
        return reply.code(400).send({ error: 'INVALID', message: '내 ERD는 신고할 수 없습니다.' });
      const created = await db.transaction(async (tx) => {
        // 같은 사람의 신고를 차례로 처리한다(동시에 보내도 하나만 남게)
        await tx
          .select({ id: users.id })
          .from(users)
          .where(eq(users.id, me.id))
          .for('no key update');
        const [open] = await tx
          .select({ id: reports.id })
          .from(reports)
          .where(
            and(
              eq(reports.diagramId, access.diagram.id),
              eq(reports.reporterId, me.id),
              eq(reports.status, 'OPEN'),
            ),
          );
        if (open) return false;
        await tx.insert(reports).values({
          diagramId: access.diagram.id,
          reporterId: me.id,
          reason: parsed.data.reason,
          detail: parsed.data.detail,
        });
        return true;
      });
      if (!created)
        return reply
          .code(409)
          .send({ error: 'CONFLICT', message: '이미 신고했습니다. 관리자가 확인 중입니다.' });
      return reply.code(201).send({ ok: true });
    },
  );
}
