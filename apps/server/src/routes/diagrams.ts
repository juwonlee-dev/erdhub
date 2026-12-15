import { and, desc, eq, gt, ilike, inArray, ne, or, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply } from 'fastify';
import * as Y from 'yjs';
import { z } from 'zod';
import {
  GENERAL_ACCESS,
  SHARE_ROLES,
  diagramDocs,
  diagramShares,
  diagramSnapshots,
  diagramThumbnails,
  diagrams,
  teamMembers,
  teams,
  users,
} from '../db/schema.js';
import {
  accessOf,
  atLeast,
  isDiagramId,
  max,
  teamAccessRole,
  teamRoleOf,
  type DiagramRow,
  type Role,
} from '../diagrams/access.js';
import type { Db } from '../db/index.js';
import { notify } from '../notifications/notify.js';
import { asPublicId, isEmail, requireUser } from './util.js';

/** 최근 자동 버전 + 날마다 하나씩 남긴 것 + 이름 붙인 것을 모두 담는 크기 */
const VERSION_LIST_LIMIT = 1200;

type Owner = Pick<typeof users.$inferSelect, 'id' | 'publicId' | 'name' | 'avatarUrl'>;

export function diagramView(
  d: DiagramRow,
  owner: Owner,
  role: Role,
  thumbnailAt: Date | null = null,
  teamName: string | null = null,
) {
  return {
    id: d.id,
    name: d.name,
    description: d.description,
    tags: d.tags,
    generalAccess: d.generalAccess,
    generalRole: d.generalRole,
    entityCount: d.entityCount,
    viewCount: d.viewCount,
    createdAt: d.createdAt.toISOString(),
    updatedAt: d.updatedAt.toISOString(),
    owner: { id: owner.id, publicId: owner.publicId, name: owner.name, avatarUrl: owner.avatarUrl },
    role,
    /** 팀 ERD면 팀(팀원은 teamRole 역할, 팀 관리자는 최소 편집자) */
    team: d.teamId ? { id: d.teamId, name: teamName ?? '' } : null,
    teamRole: d.teamRole,
    /** 미리보기 이미지가 바뀐 시각(없으면 null). 이미지 주소의 캐시 무효화에 쓴다 */
    thumbnailAt: thumbnailAt?.toISOString() ?? null,
  };
}

const DAY_MS = 86_400_000;

/** 미리보기 PNG 최대 크기 */
export const THUMBNAIL_MAX_BYTES = 300 * 1024;

/** 이름·설명·태그에 검색어가 들어 있는 ERD */
export const textMatch = (q: string) => {
  const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  return or(
    ilike(diagrams.name, like),
    ilike(diagrams.description, like),
    sql`array_to_string(${diagrams.tags}, ' ') ilike ${like}`,
  );
};

/** 키를 일정 시간 안에 처음 봤는지(조회수 중복 방지). 서버 1대 기준 메모리 */
export function firstSeen(ttlMs: number, maxKeys = 50_000) {
  const seen = new Map<string, number>();
  return {
    first(key: string) {
      const now = Date.now();
      const at = seen.get(key);
      if (at !== undefined && now - at < ttlMs) return false;
      if (seen.size >= maxKeys) seen.clear();
      seen.set(key, now);
      return true;
    },
  };
}
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const ownerCols = {
  id: users.id,
  publicId: users.publicId,
  name: users.name,
  avatarUrl: users.avatarUrl,
};

const name = z.string().trim().min(1, '이름을 입력하세요').max(100, '100자까지 입력할 수 있습니다');

const createBody = z
  .object({
    /** 오프라인에서 만든 ERD는 브라우저가 정한 id로 나중에 서버에 만든다 */
    id: z.uuid().optional(),
    /** 팀 ERD로 만들기(그 팀의 팀원이어야 한다) */
    teamId: z.uuid().optional(),
    name: name.optional(),
    /** 오프라인에서 이미 만든 ERD를 나중에 올리는 요청 */
    offline: z.boolean().optional(),
  })
  .strict();

const patchBody = z
  .object({
    name,
    description: z.string().max(1000),
    tags: z
      .array(z.string().trim().min(1).max(20, '태그는 20자까지입니다'))
      .max(10, '태그는 10개까지입니다')
      .transform((t) => [...new Set(t)]),
    generalAccess: z.enum(GENERAL_ACCESS),
    generalRole: z.enum(['VIEWER', 'COMMENTER']),
    /** 팀 ERD로 옮기기(null이면 개인 ERD로). 소유자만, 그 팀의 팀원이어야 한다 */
    teamId: z.uuid().nullable(),
    teamRole: z.enum(SHARE_ROLES),
  })
  .partial()
  .strict();

/** 권한 변경 알림에 붙는 역할 이름(공유 창과 같은 말) */
const ROLE_NAME = { EDITOR: '편집 가능', COMMENTER: '댓글 가능', VIEWER: '보기 가능' } as const;

/** publicId: 공개 ID 또는 가입한 이메일 */
const shareBody = z
  .object({
    publicId: z.string().trim().toLowerCase().min(1).max(254),
    role: z.enum(SHARE_ROLES),
  })
  .strict();

export function invalid(reply: FastifyReply, err: z.ZodError) {
  const issue = err.issues[0]!;
  return reply
    .code(400)
    .send({ error: 'INVALID', message: issue.message, field: issue.path[0] ?? null });
}

/** 내 ERD + 공유받은 ERD + 내 팀의 ERD (최근 수정순). q: 이름·설명·태그 검색 */
export async function listDiagramsOf(db: Db, me: { id: string }, q: string | undefined) {
  const shared = db
    .select({ id: diagramShares.diagramId })
    .from(diagramShares)
    .where(eq(diagramShares.userId, me.id));
  const myTeams = db
    .select({ id: teamMembers.teamId })
    .from(teamMembers)
    .where(and(eq(teamMembers.userId, me.id), eq(teamMembers.accepted, true)));
  const rows = await db
    .select({
      d: diagrams,
      owner: ownerCols,
      share: diagramShares.role,
      thumbAt: diagramThumbnails.updatedAt,
      teamName: teams.name,
      member: teamMembers.role,
    })
    .from(diagrams)
    .innerJoin(users, eq(users.id, diagrams.ownerId))
    .leftJoin(diagramThumbnails, eq(diagramThumbnails.diagramId, diagrams.id))
    .leftJoin(teams, eq(teams.id, diagrams.teamId))
    .leftJoin(
      teamMembers,
      and(
        eq(teamMembers.teamId, diagrams.teamId),
        eq(teamMembers.userId, me.id),
        eq(teamMembers.accepted, true),
      ),
    )
    .leftJoin(
      diagramShares,
      and(eq(diagramShares.diagramId, diagrams.id), eq(diagramShares.userId, me.id)),
    )
    .where(
      and(
        or(
          eq(diagrams.ownerId, me.id),
          inArray(diagrams.id, shared),
          inArray(diagrams.teamId, myTeams),
        ),
        q ? textMatch(q) : undefined,
      ),
    )
    .orderBy(desc(diagrams.updatedAt))
    .limit(q ? 20 : 500);
  return rows.map((r) =>
    diagramView(
      r.d,
      r.owner,
      r.d.ownerId === me.id
        ? 'OWNER'
        : (max(r.share, r.member ? teamAccessRole(r.member, r.d.teamRole) : null) ?? 'VIEWER'),
      r.thumbAt,
      r.teamName,
    ),
  );
}

export const DEFAULT_NAME = '새 ERD';

export async function diagramRoutes(app: FastifyInstance) {
  const { db } = app.deps;
  const views = firstSeen(60 * 60 * 1000);

  /** 접근 확인. 실패하면 응답을 보내고 null */
  async function load(
    req: { user: { id: string } | null },
    reply: FastifyReply,
    id: string,
    min: Role,
  ) {
    const access = await accessOf(db, id, req.user?.id ?? null);
    if (!access) {
      void reply.code(404).send({ error: 'NOT_FOUND', message: 'ERD를 찾을 수 없습니다.' });
      return null;
    }
    if (!atLeast(access.role, min)) {
      if (!req.user && !access.role) {
        void reply.code(401).send({ error: 'UNAUTHORIZED', message: '로그인이 필요합니다.' });
      } else {
        void reply.code(403).send({ error: 'FORBIDDEN', message: '권한이 없습니다.' });
      }
      return null;
    }
    const [owner] = await db
      .select(ownerCols)
      .from(users)
      .where(eq(users.id, access.diagram.ownerId));
    const teamName = await teamNameOf(access.diagram.teamId);
    return { diagram: access.diagram, role: access.role!, owner: owner!, teamName };
  }

  async function teamNameOf(teamId: string | null) {
    if (!teamId) return null;
    const [t] = await db.select({ name: teams.name }).from(teams).where(eq(teams.id, teamId));
    return t?.name ?? null;
  }

  /** PDF·Excel·SVG는 브라우저에서 만들므로 화면에 알려 준다 */
  const canExportFiles = async (d: DiagramRow) =>
    app.plans.enforced(await app.plans.ofDiagram(d))?.exportFiles ?? true;

  const notMember = (reply: FastifyReply) =>
    reply
      .code(403)
      .send({ error: 'FORBIDDEN', message: '그 팀의 팀원이 아닙니다.', field: 'teamId' });

  /** 내 ERD + 공유받은 ERD + 내 팀의 ERD (최근 수정순). q: 이름·설명·태그 검색(헤더 검색) */
  app.get<{ Querystring: { q?: string } }>('/api/diagrams', async (req, reply) => {
    const me = requireUser(req, reply);
    if (!me) return;
    return { diagrams: await listDiagramsOf(db, me, req.query.q?.trim().slice(0, 100)) };
  });

  app.post('/api/diagrams', { config: { idempotent: true } }, async (req, reply) => {
    const me = requireUser(req, reply);
    if (!me) return;
    const parsed = createBody.safeParse(req.body ?? {});
    if (!parsed.success) return invalid(reply, parsed.error);
    const { id, name: n, teamId, offline } = parsed.data;
    if (teamId && !(await teamRoleOf(db, teamId, me.id))) return notMember(reply);
    const find = async () =>
      id ? (await db.select().from(diagrams).where(eq(diagrams.id, id)))[0] : undefined;
    const sendExisting = (existing: typeof diagrams.$inferSelect) =>
      // 같은 요청을 다시 보낸 경우(오프라인 동기화 재시도)
      existing.ownerId === me.id
        ? { diagram: diagramView(existing, me, 'OWNER') }
        : reply.code(409).send({ error: 'CONFLICT', message: '이미 있는 ERD입니다.' });
    const existing = await find();
    if (existing) return sendExisting(existing);
    const denied = await app.plans.checkNewDiagram(me.id, offline);
    if (denied) return reply.code(403).send(denied);
    const [d] = await db
      .insert(diagrams)
      .values({
        ...(id ? { id } : {}),
        ...(teamId ? { teamId } : {}),
        ownerId: me.id,
        name: n ?? DEFAULT_NAME,
      })
      .onConflictDoNothing()
      .returning();
    // 같은 id의 요청이 동시에 와서 다른 쪽이 먼저 만든 경우
    if (!d) return sendExisting((await find())!);
    return reply
      .code(201)
      .send({ diagram: diagramView(d, me, 'OWNER', null, await teamNameOf(d.teamId)) });
  });

  app.get<{ Params: { id: string } }>('/api/diagrams/:id', async (req, reply) => {
    const r = await load(req, reply, req.params.id, 'VIEWER');
    if (!r) return;
    // 다른 사람이 열면 조회수 +1(같은 사람·IP는 1시간에 한 번)
    if (
      r.diagram.ownerId !== req.user?.id &&
      views.first(`${r.diagram.id}:${req.user?.id ?? req.ip}`)
    ) {
      await db
        .update(diagrams)
        .set({ viewCount: sql`${diagrams.viewCount} + 1` })
        .where(eq(diagrams.id, r.diagram.id));
    }
    return {
      diagram: {
        ...diagramView(r.diagram, r.owner, r.role, null, r.teamName),
        exportFiles: await canExportFiles(r.diagram),
      },
    };
  });

  app.patch<{ Params: { id: string } }>('/api/diagrams/:id', async (req, reply) => {
    const parsed = patchBody.safeParse(req.body ?? {});
    if (!parsed.success) return invalid(reply, parsed.error);
    const patch = parsed.data;
    const sharing =
      patch.generalAccess !== undefined ||
      patch.generalRole !== undefined ||
      patch.teamId !== undefined ||
      patch.teamRole !== undefined;
    const r = await load(req, reply, req.params.id, sharing ? 'OWNER' : 'EDITOR');
    if (!r) return;
    if (patch.teamId && !(await teamRoleOf(db, patch.teamId, req.user!.id))) {
      return notMember(reply);
    }
    const [d] = await db
      .update(diagrams)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(diagrams.id, r.diagram.id))
      .returning();
    if (sharing) app.collab.reconnect(r.diagram.id);
    return {
      diagram: {
        ...diagramView(d!, r.owner, r.role, null, await teamNameOf(d!.teamId)),
        exportFiles: await canExportFiles(d!),
      },
    };
  });

  /** 삭제: 소유자, 또는 팀 ERD면 팀 소유자·관리자 */
  app.delete<{ Params: { id: string } }>('/api/diagrams/:id', async (req, reply) => {
    const r = await load(req, reply, req.params.id, 'VIEWER');
    if (!r) return;
    const teamRole =
      r.diagram.teamId && req.user ? await teamRoleOf(db, r.diagram.teamId, req.user.id) : null;
    if (r.role !== 'OWNER' && teamRole !== 'OWNER' && teamRole !== 'ADMIN') {
      return reply.code(403).send({ error: 'FORBIDDEN', message: '권한이 없습니다.' });
    }
    await db.delete(diagrams).where(eq(diagrams.id, r.diagram.id));
    app.collab.drop(r.diagram.id);
    return reply.code(204).send();
  });

  /** 사본 만들기(뷰어도 가능 — §2.5) */
  app.post<{ Params: { id: string } }>(
    '/api/diagrams/:id/copy',
    { config: { idempotent: true } },
    async (req, reply) => {
      const me = requireUser(req, reply);
      if (!me) return;
      const r = await load(req, reply, req.params.id, 'VIEWER');
      if (!r) return;
      const denied = await app.plans.checkNewDiagram(me.id);
      if (denied) return reply.code(403).send(denied);
      await app.collab.flush(r.diagram.id);
      const d = await db.transaction(async (tx) => {
        const [copy] = await tx
          .insert(diagrams)
          .values({
            ownerId: me.id,
            name: `${r.diagram.name} 사본`.slice(0, 100),
            description: r.diagram.description,
            tags: r.diagram.tags,
            entityCount: r.diagram.entityCount,
          })
          .returning();
        await tx.execute(sql`
        insert into ${diagramDocs} (diagram_id, state)
        select ${copy!.id}, state from ${diagramDocs} where diagram_id = ${r.diagram.id}`);
        return copy!;
      });
      return reply.code(201).send({ diagram: diagramView(d, me, 'OWNER') });
    },
  );

  // ───────── 공유(사람별 역할) ─────────
  /** 공유 목록: 접근할 수 있는 로그인 사용자는 볼 수 있다(바꾸는 것은 소유자만) */
  app.get<{ Params: { id: string } }>('/api/diagrams/:id/shares', async (req, reply) => {
    const r = await load(req, reply, req.params.id, 'VIEWER');
    if (!r) return;
    if (!req.user) {
      return reply.code(401).send({ error: 'UNAUTHORIZED', message: '로그인이 필요합니다.' });
    }
    const rows = await db
      .select({ user: ownerCols, role: diagramShares.role })
      .from(diagramShares)
      .innerJoin(users, eq(users.id, diagramShares.userId))
      .where(eq(diagramShares.diagramId, r.diagram.id))
      .orderBy(diagramShares.createdAt);
    return { shares: rows };
  });

  app.put<{ Params: { id: string } }>('/api/diagrams/:id/shares', async (req, reply) => {
    const parsed = shareBody.safeParse(req.body ?? {});
    if (!parsed.success) return invalid(reply, parsed.error);
    const r = await load(req, reply, req.params.id, 'OWNER');
    if (!r) return;
    const key = parsed.data.publicId;
    const [target] = await db
      .select(ownerCols)
      .from(users)
      .where(
        isEmail(key) ? eq(sql`lower(${users.email})`, key) : eq(users.publicId, asPublicId(key)),
      );
    if (!target) {
      return reply.code(404).send({
        error: 'USER_NOT_FOUND',
        message: isEmail(key)
          ? '그 이메일로 가입한 사용자가 없습니다.'
          : '사용자를 찾을 수 없습니다.',
        field: 'publicId',
      });
    }
    if (target.id === r.diagram.ownerId) {
      return reply.code(400).send({
        error: 'INVALID',
        message: '소유자는 이미 모든 권한이 있습니다.',
        field: 'publicId',
      });
    }
    const [before] = await db
      .select({ role: diagramShares.role })
      .from(diagramShares)
      .where(and(eq(diagramShares.diagramId, r.diagram.id), eq(diagramShares.userId, target.id)));
    if (parsed.data.role === 'EDITOR' && before?.role !== 'EDITOR') {
      const editors = await db.$count(
        diagramShares,
        and(eq(diagramShares.diagramId, r.diagram.id), eq(diagramShares.role, 'EDITOR')),
      );
      const denied = await app.plans.check(
        await app.plans.ofDiagram(r.diagram),
        'editors',
        editors,
        r.diagram.ownerId === req.user!.id,
      );
      if (denied) return reply.code(403).send(denied);
    }
    await db
      .insert(diagramShares)
      .values({ diagramId: r.diagram.id, userId: target.id, role: parsed.data.role })
      .onConflictDoUpdate({
        target: [diagramShares.diagramId, diagramShares.userId],
        set: { role: parsed.data.role },
      });
    app.collab.reconnect(r.diagram.id);
    // 처음 초대하면 초대 알림, 역할이 바뀌면 권한 변경 알림(승인 절차 없음)
    if (before?.role !== parsed.data.role) {
      const me = req.user!;
      await notify(db, [
        {
          userId: target.id,
          kind: before ? 'DIAGRAM_ROLE_CHANGED' : 'DIAGRAM_SHARED',
          actorId: me.id,
          diagramId: r.diagram.id,
          link: `/d/${r.diagram.id}`,
          message: before
            ? `${me.name}님이 "${r.diagram.name}" ERD 권한을 '${ROLE_NAME[parsed.data.role]}'(으)로 바꿨습니다.`
            : `${me.name}님이 "${r.diagram.name}" ERD를 공유했습니다.`,
        },
      ]);
    }
    return { share: { user: target, role: parsed.data.role } };
  });

  app.delete<{ Params: { id: string; userId: string } }>(
    '/api/diagrams/:id/shares/:userId',
    async (req, reply) => {
      const r = await load(req, reply, req.params.id, 'OWNER');
      if (!r) return;
      if (!isDiagramId(req.params.userId)) return reply.code(204).send();
      const removed = await db
        .delete(diagramShares)
        .where(
          and(
            eq(diagramShares.diagramId, r.diagram.id),
            eq(diagramShares.userId, req.params.userId),
          ),
        )
        .returning({ userId: diagramShares.userId });
      app.collab.reconnect(r.diagram.id);
      if (removed.length) {
        const me = req.user!;
        await notify(db, [
          {
            userId: req.params.userId,
            kind: 'DIAGRAM_ROLE_CHANGED',
            actorId: me.id,
            diagramId: r.diagram.id,
            message: `${me.name}님이 "${r.diagram.name}" ERD 액세스를 삭제했습니다.`,
          },
        ]);
      }
      return reply.code(204).send();
    },
  );

  // ───────── 문서 상태·스냅샷·체크포인트(M6) ─────────
  const empty = Buffer.from(Y.encodeStateAsUpdate(new Y.Doc()));

  /** 현재 문서 상태(Yjs 업데이트). 도메인 가져오기·내보내기 등에서 읽기 전용으로 쓴다 */
  async function stateOf(diagramId: string): Promise<Buffer> {
    await app.collab.flush(diagramId);
    const [row] = await db
      .select({ state: diagramDocs.state })
      .from(diagramDocs)
      .where(eq(diagramDocs.diagramId, diagramId));
    return row ? Buffer.from(row.state) : empty;
  }

  const binary = (reply: FastifyReply, state: Uint8Array) =>
    reply
      .header('content-type', 'application/octet-stream')
      .header('cache-control', 'no-store')
      .send(Buffer.from(state));

  app.get<{ Params: { id: string } }>('/api/diagrams/:id/state', async (req, reply) => {
    const r = await load(req, reply, req.params.id, 'VIEWER');
    if (!r) return;
    return binary(reply, await stateOf(r.diagram.id));
  });

  // ───────── 미리보기 이미지 ─────────
  app.addContentTypeParser(
    'image/png',
    { parseAs: 'buffer', bodyLimit: THUMBNAIL_MAX_BYTES },
    (_req, body, done) => done(null, body),
  );

  app.put<{ Params: { id: string }; Body: Buffer }>(
    '/api/diagrams/:id/thumbnail',
    async (req, reply) => {
      const r = await load(req, reply, req.params.id, 'EDITOR');
      if (!r) return;
      const body = req.body;
      if (!Buffer.isBuffer(body) || !PNG_SIGNATURE.every((b, i) => body[i] === b)) {
        return reply.code(400).send({ error: 'INVALID', message: 'PNG 이미지가 아닙니다.' });
      }
      await db
        .insert(diagramThumbnails)
        .values({ diagramId: r.diagram.id, image: body })
        .onConflictDoUpdate({
          target: diagramThumbnails.diagramId,
          set: { image: body, updatedAt: sql`now()` },
        });
      return reply.code(204).send();
    },
  );

  app.get<{ Params: { id: string } }>('/api/diagrams/:id/thumbnail', async (req, reply) => {
    const r = await load(req, reply, req.params.id, 'VIEWER');
    if (!r) return;
    const [t] = await db
      .select({ image: diagramThumbnails.image })
      .from(diagramThumbnails)
      .where(eq(diagramThumbnails.diagramId, r.diagram.id));
    if (!t) return reply.code(404).send({ error: 'NOT_FOUND', message: '미리보기가 없습니다.' });
    // 주소에 ?v=시각을 붙여 부르므로 오래 캐시해도 된다(권한은 매번 확인하지 않음 → private)
    return reply
      .header('content-type', 'image/png')
      .header('cache-control', 'private, max-age=86400')
      .send(Buffer.from(t.image));
  });

  const snapshotCols = {
    id: diagramSnapshots.id,
    kind: diagramSnapshots.kind,
    name: diagramSnapshots.name,
    entityCount: diagramSnapshots.entityCount,
    createdAt: diagramSnapshots.createdAt,
    creatorName: users.name,
    creatorAvatarUrl: users.avatarUrl,
  };
  interface SnapshotRow {
    id: string;
    kind: string;
    name: string;
    entityCount: number;
    createdAt: Date;
    creatorName: string | null;
    creatorAvatarUrl: string | null;
  }
  const snapshotView = (s: SnapshotRow) => ({
    id: s.id,
    kind: s.kind,
    name: s.name,
    entityCount: s.entityCount,
    createdAt: s.createdAt.toISOString(),
    creator: s.creatorName === null ? null : { name: s.creatorName, avatarUrl: s.creatorAvatarUrl },
  });

  app.get<{ Params: { id: string }; Querystring: { kind?: string } }>(
    '/api/diagrams/:id/snapshots',
    async (req, reply) => {
      const kind = req.query.kind === 'AUTO' ? 'AUTO' : 'MANUAL';
      const r = await load(req, reply, req.params.id, 'VIEWER');
      if (!r) return;
      const rows = await db
        .select(snapshotCols)
        .from(diagramSnapshots)
        .leftJoin(users, eq(users.id, diagramSnapshots.createdBy))
        .where(and(eq(diagramSnapshots.diagramId, r.diagram.id), eq(diagramSnapshots.kind, kind)))
        .orderBy(desc(diagramSnapshots.createdAt))
        .limit(100);
      return { snapshots: rows.map(snapshotView) };
    },
  );

  /** 이름 붙인 버전(스냅샷 포함)을 하나 더 만들 수 있는지 */
  async function checkNamed(d: DiagramRow, userId: string | undefined) {
    const named = await db.$count(
      diagramSnapshots,
      and(
        eq(diagramSnapshots.diagramId, d.id),
        or(eq(diagramSnapshots.kind, 'MANUAL'), ne(diagramSnapshots.name, '')),
      ),
    );
    return app.plans.check(await app.plans.ofDiagram(d), 'snapshots', named, d.ownerId === userId);
  }

  const snapshotBody = z.object({ name: z.string().trim().max(100).optional() }).strict();

  app.post<{ Params: { id: string } }>(
    '/api/diagrams/:id/snapshots',
    { config: { idempotent: true } },
    async (req, reply) => {
      const parsed = snapshotBody.safeParse(req.body ?? {});
      if (!parsed.success) return invalid(reply, parsed.error);
      const me = requireUser(req, reply);
      if (!me) return;
      const r = await load(req, reply, req.params.id, 'EDITOR');
      if (!r) return;
      const denied = await checkNamed(r.diagram, me.id);
      if (denied) return reply.code(403).send(denied);
      const state = await stateOf(r.diagram.id);
      const doc = new Y.Doc();
      Y.applyUpdate(doc, state);
      const [row] = await db
        .insert(diagramSnapshots)
        .values({
          diagramId: r.diagram.id,
          kind: 'MANUAL',
          name: parsed.data.name ?? '',
          state,
          entityCount: doc.getMap('entities').size,
          createdBy: me.id,
        })
        .returning({ id: diagramSnapshots.id });
      const [s] = await db
        .select(snapshotCols)
        .from(diagramSnapshots)
        .leftJoin(users, eq(users.id, diagramSnapshots.createdBy))
        .where(eq(diagramSnapshots.id, row!.id));
      return reply.code(201).send({ snapshot: snapshotView(s!) });
    },
  );

  /**
   * 버전 기록(편집자만): 자동 버전과 이름 붙인 스냅샷을 최신순으로.
   * current = 마지막 버전 이후 아직 버전으로 남지 않은 변경을 한 사람들(없으면 null)
   */
  app.get<{ Params: { id: string } }>('/api/diagrams/:id/versions', async (req, reply) => {
    const r = await load(req, reply, req.params.id, 'EDITOR');
    if (!r) return;
    const days = app.plans.enforced(await app.plans.ofDiagram(r.diagram))?.versionDays ?? null;
    const rows = await db
      .select({ ...snapshotCols, editors: diagramSnapshots.editors })
      .from(diagramSnapshots)
      .leftJoin(users, eq(users.id, diagramSnapshots.createdBy))
      .where(
        and(
          eq(diagramSnapshots.diagramId, r.diagram.id),
          days === null
            ? undefined
            : or(
                eq(diagramSnapshots.kind, 'MANUAL'),
                ne(diagramSnapshots.name, ''),
                gt(diagramSnapshots.createdAt, new Date(Date.now() - days * DAY_MS)),
              ),
        ),
      )
      .orderBy(desc(diagramSnapshots.createdAt))
      .limit(VERSION_LIST_LIMIT);
    const pendingIds = app.collab.pendingEditors(r.diagram.id);
    const ids = [...new Set([...rows.flatMap((v) => v.editors), ...(pendingIds ?? [])])];
    const people = new Map(
      (ids.length
        ? await db
            .select({ id: users.id, name: users.name, avatarUrl: users.avatarUrl })
            .from(users)
            .where(inArray(users.id, ids))
        : []
      ).map((u) => [u.id, u]),
    );
    const editorsOf = (list: string[]) => list.flatMap((id) => people.get(id) ?? []);
    return {
      versions: rows.map((v) => ({ ...snapshotView(v), editors: editorsOf(v.editors) })),
      current: pendingIds && { editors: editorsOf(pendingIds) },
      /** 요금제로 볼 수 있는 기간(일). 제한이 없으면 null */
      days,
    };
  });

  /** 지금 상태를 버전으로 남긴다(바뀐 것이 없으면 그대로). 이 버전으로 되돌리기 전에 부른다 */
  app.post<{ Params: { id: string } }>('/api/diagrams/:id/versions', async (req, reply) => {
    const r = await load(req, reply, req.params.id, 'EDITOR');
    if (!r) return;
    await app.collab.saveVersion(r.diagram.id);
    return reply.code(204).send();
  });

  /** 스냅샷 찾기(이 ERD의 것만). 실패하면 응답을 보내고 null */
  async function loadSnapshot(
    req: { user: { id: string } | null; params: { id: string; sid: string } },
    reply: FastifyReply,
    min: Role,
  ) {
    const r = await load(req, reply, req.params.id, min);
    if (!r) return null;
    const [s] = isDiagramId(req.params.sid)
      ? await db
          .select()
          .from(diagramSnapshots)
          .where(
            and(
              eq(diagramSnapshots.id, req.params.sid),
              eq(diagramSnapshots.diagramId, r.diagram.id),
            ),
          )
      : [];
    if (!s) {
      void reply.code(404).send({ error: 'NOT_FOUND', message: '스냅샷을 찾을 수 없습니다.' });
      return null;
    }
    return { ...r, snapshot: s };
  }

  /** 요금제로 볼 수 있는 기간이 지난 자동 버전인지(이름 붙인 것은 언제나 볼 수 있다) */
  async function checkAge(
    d: DiagramRow,
    s: typeof diagramSnapshots.$inferSelect,
    userId: string | undefined,
  ) {
    if (s.kind === 'MANUAL' || s.name) return null;
    const age = Math.floor((Date.now() - s.createdAt.getTime()) / DAY_MS);
    return app.plans.check(await app.plans.ofDiagram(d), 'versionDays', age, d.ownerId === userId);
  }

  app.get<{ Params: { id: string; sid: string } }>(
    '/api/diagrams/:id/snapshots/:sid/state',
    async (req, reply) => {
      const r = await loadSnapshot(req, reply, 'VIEWER');
      if (!r) return;
      const denied = await checkAge(r.diagram, r.snapshot, req.user?.id);
      if (denied) return reply.code(403).send(denied);
      return binary(reply, r.snapshot.state);
    },
  );

  /** 버전·스냅샷 이름 바꾸기. 이름 붙인 자동 버전은 오래돼도 지우지 않는다 */
  app.patch<{ Params: { id: string; sid: string } }>(
    '/api/diagrams/:id/snapshots/:sid',
    async (req, reply) => {
      const parsed = z
        .object({ name: z.string().trim().max(100) })
        .strict()
        .safeParse(req.body);
      if (!parsed.success) return invalid(reply, parsed.error);
      const r = await loadSnapshot(req, reply, 'EDITOR');
      if (!r) return;
      if (parsed.data.name && r.snapshot.kind === 'AUTO' && !r.snapshot.name) {
        const denied =
          (await checkAge(r.diagram, r.snapshot, req.user?.id)) ??
          (await checkNamed(r.diagram, req.user?.id));
        if (denied) return reply.code(403).send(denied);
      }
      await db
        .update(diagramSnapshots)
        .set({ name: parsed.data.name })
        .where(eq(diagramSnapshots.id, r.snapshot.id));
      return reply.code(204).send();
    },
  );

  app.delete<{ Params: { id: string; sid: string } }>(
    '/api/diagrams/:id/snapshots/:sid',
    async (req, reply) => {
      const r = await loadSnapshot(req, reply, 'EDITOR');
      if (!r) return;
      await db.delete(diagramSnapshots).where(eq(diagramSnapshots.id, r.snapshot.id));
      return reply.code(204).send();
    },
  );

  /** 스냅샷 복원: 원본을 덮어쓰지 않고 내 소유의 새 ERD로 만든다 */
  app.post<{ Params: { id: string; sid: string } }>(
    '/api/diagrams/:id/snapshots/:sid/restore',
    { config: { idempotent: true } },
    async (req, reply) => {
      const me = requireUser(req, reply);
      if (!me) return;
      const r = await loadSnapshot(req, reply, 'EDITOR');
      if (!r) return;
      const denied =
        (await checkAge(r.diagram, r.snapshot, me.id)) ?? (await app.plans.checkNewDiagram(me.id));
      if (denied) return reply.code(403).send(denied);
      const at = r.snapshot.createdAt.toISOString().slice(0, 19).replace('T', ' ');
      const d = await db.transaction(async (tx) => {
        const [copy] = await tx
          .insert(diagrams)
          .values({
            ownerId: me.id,
            name: `${r.diagram.name} - ${r.snapshot.name || at}`.slice(0, 100),
            description: r.diagram.description,
            tags: r.diagram.tags,
            entityCount: r.snapshot.entityCount,
          })
          .returning();
        await tx.insert(diagramDocs).values({ diagramId: copy!.id, state: r.snapshot.state });
        return copy!;
      });
      return reply.code(201).send({ diagram: diagramView(d, me, 'OWNER') });
    },
  );
}
