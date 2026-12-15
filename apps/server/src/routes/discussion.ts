import { and, asc, count, desc, eq, gt, inArray, lt, ne, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  COMMENT_TARGETS,
  chatMessages,
  chatReads,
  commentThreads,
  comments,
  diagramShares,
  diagrams,
  teamMembers,
  users,
} from '../db/schema.js';
import { accessOf, atLeast, isDiagramId, type Role } from '../diagrams/access.js';
import { notify, type NewNotification } from '../notifications/notify.js';

const body = z
  .string()
  .trim()
  .min(1, '내용을 입력하세요')
  .max(2000, '2000자까지 입력할 수 있습니다');
const threadBody = z
  .object({
    targetType: z.enum(COMMENT_TARGETS),
    targetId: z.string().max(100).default(''),
    body,
  })
  .strict();
const textBody = z.object({ body }).strict();
const resolveBody = z.object({ resolved: z.boolean() }).strict();
const chatBody = z
  .object({ body: z.string().trim().min(1).max(1000, '1000자까지 입력할 수 있습니다') })
  .strict();

const CHAT_PAGE = 30;
const MENTION = /(?:^|[^a-z0-9_-])@([a-z0-9][a-z0-9_-]{2,29})/g;

function invalid(reply: FastifyReply, err: z.ZodError) {
  const issue = err.issues[0]!;
  return reply
    .code(400)
    .send({ error: 'INVALID', message: issue.message, field: issue.path[0] ?? null });
}

const personCols = {
  id: users.id,
  publicId: users.publicId,
  name: users.name,
  avatarUrl: users.avatarUrl,
};

/** 댓글(§2.4)과 ERD 채팅. 실시간 반영은 열린 방에 "다시 불러오기" 신호를 보낸다 */
export async function discussionRoutes(app: FastifyInstance) {
  const { db } = app.deps;

  async function load(req: FastifyRequest, reply: FastifyReply, id: string, min: Role) {
    const access = await accessOf(db, id, req.user?.id ?? null);
    if (!access) {
      void reply.code(404).send({ error: 'NOT_FOUND', message: 'ERD를 찾을 수 없습니다.' });
      return null;
    }
    if (!atLeast(access.role, min)) {
      if (!req.user) {
        void reply.code(401).send({ error: 'UNAUTHORIZED', message: '로그인이 필요합니다.' });
      } else {
        void reply.code(403).send({ error: 'FORBIDDEN', message: '권한이 없습니다.' });
      }
      return null;
    }
    return { diagram: access.diagram, role: access.role!, me: req.user };
  }

  /** ERD에 접근할 수 있는 사람(멘션 자동완성·알림 대상): 소유자, 공유받은 사람, 팀원 */
  async function peopleOf(d: typeof diagrams.$inferSelect) {
    const owner = await db.select(personCols).from(users).where(eq(users.id, d.ownerId));
    const shared = await db
      .select(personCols)
      .from(diagramShares)
      .innerJoin(users, eq(users.id, diagramShares.userId))
      .where(eq(diagramShares.diagramId, d.id));
    const team = d.teamId
      ? await db
          .select(personCols)
          .from(teamMembers)
          .innerJoin(users, eq(users.id, teamMembers.userId))
          .where(and(eq(teamMembers.teamId, d.teamId), eq(teamMembers.accepted, true)))
      : [];
    const byId = new Map([...owner, ...shared, ...team].map((p) => [p.id, p]));
    return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name, 'ko'));
  }

  const changed = (
    diagramId: string,
    type: 'comments' | 'chat' | 'chat-read',
    extra: { deleted?: string; userId?: string } = {},
  ) => app.collab.broadcast(diagramId, { type, ...extra });

  async function threadsOf(diagramId: string) {
    const threads = await db
      .select()
      .from(commentThreads)
      .where(eq(commentThreads.diagramId, diagramId))
      .orderBy(asc(commentThreads.createdAt));
    if (!threads.length) return [];
    const rows = await db
      .select({ c: comments, author: personCols })
      .from(comments)
      .innerJoin(users, eq(users.id, comments.authorId))
      .where(
        inArray(
          comments.threadId,
          threads.map((t) => t.id),
        ),
      )
      .orderBy(asc(comments.createdAt));
    const resolvers = new Map(
      (
        await db
          .select({ id: users.id, name: users.name })
          .from(users)
          .where(
            inArray(
              users.id,
              threads.map((t) => t.resolvedBy).filter((x): x is string => !!x),
            ),
          )
      ).map((u) => [u.id, u.name]),
    );
    return threads.map((t) => ({
      id: t.id,
      targetType: t.targetType,
      targetId: t.targetId,
      createdBy: t.createdBy,
      resolved: t.resolvedAt !== null,
      resolvedBy: t.resolvedBy ? (resolvers.get(t.resolvedBy) ?? null) : null,
      resolvedAt: t.resolvedAt?.toISOString() ?? null,
      createdAt: t.createdAt.toISOString(),
      comments: rows
        .filter((r) => r.c.threadId === t.id)
        .map((r) => ({
          id: r.c.id,
          body: r.c.body,
          author: r.author,
          createdAt: r.c.createdAt.toISOString(),
          editedAt: r.c.editedAt?.toISOString() ?? null,
        })),
    }));
  }

  /** 본문의 @공개ID 중 ERD에 접근할 수 있는 사람 */
  async function mentionsIn(text: string, d: typeof diagrams.$inferSelect) {
    const ids = new Set([...text.toLowerCase().matchAll(MENTION)].map((m) => m[1]!));
    if (!ids.size) return [];
    return (await peopleOf(d)).filter((p) => ids.has(p.publicId));
  }

  /** 멘션 → MENTION, 이 스레드에 글을 쓴 다른 사람 → REPLY 알림 */
  async function notifyComment(
    d: typeof diagrams.$inferSelect,
    me: { id: string; name: string },
    threadId: string,
    text: string,
    mentioned: { id: string }[],
  ) {
    const link = `/d/${d.id}?thread=${threadId}`;
    const preview = text.length > 60 ? `${text.slice(0, 60)}…` : text;
    const list: NewNotification[] = mentioned.map((p) => ({
      userId: p.id,
      kind: 'MENTION',
      actorId: me.id,
      diagramId: d.id,
      link,
      message: `${me.name}님이 "${d.name}" ERD에서 회원님을 언급했습니다: ${preview}`,
    }));
    const participants = await db
      .selectDistinct({ id: comments.authorId })
      .from(comments)
      .where(eq(comments.threadId, threadId));
    for (const p of participants) {
      if (p.id === me.id || mentioned.some((m) => m.id === p.id)) continue;
      list.push({
        userId: p.id,
        kind: 'REPLY',
        actorId: me.id,
        diagramId: d.id,
        link,
        message: `${me.name}님이 "${d.name}" ERD의 댓글에 답글을 남겼습니다: ${preview}`,
      });
    }
    await notify(db, list);
  }

  async function threadIn(diagramId: string, threadId: string) {
    if (!isDiagramId(threadId)) return null;
    const [t] = await db
      .select()
      .from(commentThreads)
      .where(and(eq(commentThreads.id, threadId), eq(commentThreads.diagramId, diagramId)));
    return t ?? null;
  }
  const noThread = (reply: FastifyReply) =>
    reply.code(404).send({ error: 'NOT_FOUND', message: '댓글을 찾을 수 없습니다.' });

  app.get<{ Params: { id: string } }>('/api/diagrams/:id/people', async (req, reply) => {
    const r = await load(req, reply, req.params.id, 'VIEWER');
    if (!r) return;
    return { people: await peopleOf(r.diagram) };
  });

  // ───────── 댓글 ─────────
  app.get<{ Params: { id: string } }>('/api/diagrams/:id/comments', async (req, reply) => {
    const r = await load(req, reply, req.params.id, 'VIEWER');
    if (!r) return;
    return { threads: await threadsOf(r.diagram.id) };
  });

  app.post<{ Params: { id: string } }>(
    '/api/diagrams/:id/comments',
    { config: { idempotent: true } },
    async (req, reply) => {
      const parsed = threadBody.safeParse(req.body ?? {});
      if (!parsed.success) return invalid(reply, parsed.error);
      const r = await load(req, reply, req.params.id, 'COMMENTER');
      if (!r) return;
      const me = r.me!;
      const { targetType, targetId, body: text } = parsed.data;
      const mentioned = await mentionsIn(text, r.diagram);
      const thread = await db.transaction(async (tx) => {
        const [t] = await tx
          .insert(commentThreads)
          .values({
            diagramId: r.diagram.id,
            targetType,
            targetId: targetType === 'diagram' ? '' : targetId,
            createdBy: me.id,
          })
          .returning();
        await tx.insert(comments).values({
          threadId: t!.id,
          authorId: me.id,
          body: text,
          mentions: mentioned.map((p) => p.id),
        });
        return t!;
      });
      await notifyComment(r.diagram, me, thread.id, text, mentioned);
      changed(r.diagram.id, 'comments');
      return reply.code(201).send({ thread: { id: thread.id } });
    },
  );

  app.post<{ Params: { id: string; threadId: string } }>(
    '/api/diagrams/:id/comments/:threadId/replies',
    { config: { idempotent: true } },
    async (req, reply) => {
      const parsed = textBody.safeParse(req.body ?? {});
      if (!parsed.success) return invalid(reply, parsed.error);
      const r = await load(req, reply, req.params.id, 'COMMENTER');
      if (!r) return;
      const t = await threadIn(r.diagram.id, req.params.threadId);
      if (!t) return noThread(reply);
      const me = r.me!;
      const mentioned = await mentionsIn(parsed.data.body, r.diagram);
      await notifyComment(r.diagram, me, t.id, parsed.data.body, mentioned);
      const [c] = await db
        .insert(comments)
        .values({
          threadId: t.id,
          authorId: me.id,
          body: parsed.data.body,
          mentions: mentioned.map((p) => p.id),
        })
        .returning();
      // 답글이 달리면 다시 열린다
      if (t.resolvedAt) {
        await db
          .update(commentThreads)
          .set({ resolvedAt: null, resolvedBy: null })
          .where(eq(commentThreads.id, t.id));
      }
      changed(r.diagram.id, 'comments');
      return reply.code(201).send({ comment: { id: c!.id } });
    },
  );

  /** 내 댓글 고치기 */
  app.patch<{ Params: { id: string; threadId: string; commentId: string } }>(
    '/api/diagrams/:id/comments/:threadId/replies/:commentId',
    async (req, reply) => {
      const parsed = textBody.safeParse(req.body ?? {});
      if (!parsed.success) return invalid(reply, parsed.error);
      const r = await load(req, reply, req.params.id, 'COMMENTER');
      if (!r) return;
      const t = await threadIn(r.diagram.id, req.params.threadId);
      if (!t || !isDiagramId(req.params.commentId)) return noThread(reply);
      const [c] = await db
        .update(comments)
        .set({ body: parsed.data.body, editedAt: new Date() })
        .where(
          and(
            eq(comments.id, req.params.commentId),
            eq(comments.threadId, t.id),
            eq(comments.authorId, r.me!.id),
          ),
        )
        .returning();
      if (!c)
        return reply.code(403).send({ error: 'FORBIDDEN', message: '내 댓글만 고칠 수 있습니다.' });
      changed(r.diagram.id, 'comments');
      return reply.code(204).send();
    },
  );

  /** 내 댓글 지우기. 마지막 댓글이면 스레드도 지운다 */
  app.delete<{ Params: { id: string; threadId: string; commentId: string } }>(
    '/api/diagrams/:id/comments/:threadId/replies/:commentId',
    async (req, reply) => {
      const r = await load(req, reply, req.params.id, 'COMMENTER');
      if (!r) return;
      const t = await threadIn(r.diagram.id, req.params.threadId);
      if (!t || !isDiagramId(req.params.commentId)) return noThread(reply);
      const [c] = await db
        .delete(comments)
        .where(
          and(
            eq(comments.id, req.params.commentId),
            eq(comments.threadId, t.id),
            eq(comments.authorId, r.me!.id),
          ),
        )
        .returning();
      if (!c)
        return reply.code(403).send({ error: 'FORBIDDEN', message: '내 댓글만 지울 수 있습니다.' });
      const [left] = await db
        .select({ id: comments.id })
        .from(comments)
        .where(eq(comments.threadId, t.id))
        .limit(1);
      if (!left) await db.delete(commentThreads).where(eq(commentThreads.id, t.id));
      changed(r.diagram.id, 'comments');
      return reply.code(204).send();
    },
  );

  /** 해결·다시 열기: 스레드를 연 사람 또는 편집자 이상 */
  app.post<{ Params: { id: string; threadId: string } }>(
    '/api/diagrams/:id/comments/:threadId/resolve',
    async (req, reply) => {
      const parsed = resolveBody.safeParse(req.body ?? {});
      if (!parsed.success) return invalid(reply, parsed.error);
      const r = await load(req, reply, req.params.id, 'COMMENTER');
      if (!r) return;
      const t = await threadIn(r.diagram.id, req.params.threadId);
      if (!t) return noThread(reply);
      if (t.createdBy !== r.me!.id && !atLeast(r.role, 'EDITOR')) {
        return reply.code(403).send({ error: 'FORBIDDEN', message: '권한이 없습니다.' });
      }
      await db
        .update(commentThreads)
        .set(
          parsed.data.resolved
            ? { resolvedAt: new Date(), resolvedBy: r.me!.id }
            : { resolvedAt: null, resolvedBy: null },
        )
        .where(eq(commentThreads.id, t.id));
      changed(r.diagram.id, 'comments');
      return reply.code(204).send();
    },
  );

  // ───────── 채팅 ─────────
  /** 최근 메시지(before 이전 30개). 오래된 것부터 */
  app.get<{ Params: { id: string }; Querystring: { before?: string } }>(
    '/api/diagrams/:id/chat',
    async (req, reply) => {
      const r = await load(req, reply, req.params.id, 'VIEWER');
      if (!r) return;
      const before = req.query.before ? new Date(req.query.before) : null;
      const rows = await db
        .select({ m: chatMessages, user: personCols })
        .from(chatMessages)
        .innerJoin(users, eq(users.id, chatMessages.userId))
        .where(
          and(
            eq(chatMessages.diagramId, r.diagram.id),
            before && !Number.isNaN(before.getTime())
              ? lt(chatMessages.createdAt, before)
              : undefined,
          ),
        )
        .orderBy(desc(chatMessages.createdAt))
        .limit(CHAT_PAGE);
      return {
        messages: rows.reverse().map(({ m, user }) => ({
          id: m.id,
          body: m.body,
          user,
          createdAt: m.createdAt.toISOString(),
        })),
        hasMore: rows.length === CHAT_PAGE,
      };
    },
  );

  /**
   * 읽지 않은 메시지 수: 내가 마지막으로 읽은 뒤 다른 사람(여럿일 수 있음)이 보낸 메시지.
   * 읽은 기록이 없으면(처음 연 ERD) 지금까지를 읽은 것으로 기록한다
   */
  app.get<{ Params: { id: string } }>('/api/diagrams/:id/chat/unread', async (req, reply) => {
    const r = await load(req, reply, req.params.id, 'VIEWER');
    if (!r) return;
    if (!r.me) return { unread: 0 };
    const [read] = await db
      .select({ at: chatReads.lastReadAt })
      .from(chatReads)
      .where(and(eq(chatReads.diagramId, r.diagram.id), eq(chatReads.userId, r.me.id)));
    if (!read) {
      await db
        .insert(chatReads)
        .values({ diagramId: r.diagram.id, userId: r.me.id })
        .onConflictDoNothing();
      return { unread: 0 };
    }
    const [row] = await db
      .select({ n: count() })
      .from(chatMessages)
      .where(
        and(
          eq(chatMessages.diagramId, r.diagram.id),
          gt(chatMessages.createdAt, read.at),
          ne(chatMessages.userId, r.me.id),
        ),
      );
    return { unread: row?.n ?? 0 };
  });

  /** 지금까지 읽음. 같은 사람의 다른 기기에서도 배지가 꺼지도록 알린다 */
  app.post<{ Params: { id: string } }>('/api/diagrams/:id/chat/read', async (req, reply) => {
    const r = await load(req, reply, req.params.id, 'VIEWER');
    if (!r) return;
    if (!r.me) return reply.code(204).send();
    // 메시지 시각과 같은 DB 시계를 쓴다
    await db
      .insert(chatReads)
      .values({ diagramId: r.diagram.id, userId: r.me.id })
      .onConflictDoUpdate({
        target: [chatReads.diagramId, chatReads.userId],
        set: { lastReadAt: sql`now()` },
      });
    changed(r.diagram.id, 'chat-read', { userId: r.me.id });
    return reply.code(204).send();
  });

  app.post<{ Params: { id: string } }>(
    '/api/diagrams/:id/chat',
    { config: { idempotent: true } },
    async (req, reply) => {
      const parsed = chatBody.safeParse(req.body ?? {});
      if (!parsed.success) return invalid(reply, parsed.error);
      const r = await load(req, reply, req.params.id, 'COMMENTER');
      if (!r) return;
      const [m] = await db
        .insert(chatMessages)
        .values({ diagramId: r.diagram.id, userId: r.me!.id, body: parsed.data.body })
        .returning();
      changed(r.diagram.id, 'chat');
      return reply.code(201).send({ message: { id: m!.id } });
    },
  );

  app.delete<{ Params: { id: string; messageId: string } }>(
    '/api/diagrams/:id/chat/:messageId',
    async (req, reply) => {
      const r = await load(req, reply, req.params.id, 'COMMENTER');
      if (!r) return;
      if (!isDiagramId(req.params.messageId)) return reply.code(204).send();
      const [m] = await db
        .delete(chatMessages)
        .where(
          and(
            eq(chatMessages.id, req.params.messageId),
            eq(chatMessages.diagramId, r.diagram.id),
            eq(chatMessages.userId, r.me!.id),
          ),
        )
        .returning();
      if (!m)
        return reply
          .code(403)
          .send({ error: 'FORBIDDEN', message: '내 메시지만 지울 수 있습니다.' });
      changed(r.diagram.id, 'chat', { deleted: m.id });
      return reply.code(204).send();
    },
  );
}
