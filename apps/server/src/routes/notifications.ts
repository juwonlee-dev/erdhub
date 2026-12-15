import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { ServerResponse } from 'node:http';
import { notifications, teamMembers, users } from '../db/schema.js';
import { isDiagramId } from '../diagrams/access.js';
import { onNotify } from '../notifications/notify.js';
import { requireUser } from './util.js';

const PAGE = 50;

export async function notificationRoutes(app: FastifyInstance) {
  const { db } = app.deps;

  /**
   * 실시간 알림(SSE): 새 알림이 생기면 "notification" 이벤트만 보낸다(내용은 목록 API로).
   * 받은 화면은 알림·내 ERD·팀 목록을 새로 읽는다. 끊기면 브라우저가 알아서 다시 붙는다
   */
  const streams = new Set<ServerResponse>();
  app.addHook('onClose', async () => {
    for (const res of streams) res.end();
  });
  app.get('/api/notifications/stream', async (req, reply) => {
    const me = requireUser(req, reply);
    if (!me) return;
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write('retry: 5000\n\n');
    streams.add(res);
    const off = onNotify(me.id, () => res.write('event: notification\ndata: {}\n\n'));
    // 중간 프록시가 쉬는 연결을 끊지 않게
    const ping = setInterval(() => res.write(': ping\n\n'), 25_000);
    req.raw.on('close', () => {
      clearInterval(ping);
      off();
      streams.delete(res);
    });
  });

  /**
   * 최근 알림 50개와 안 읽은 개수. 팀 초대는 아직 답하지 않았는지(pending)도 알려 준다.
   * 거절한 뒤 다시 초대받으면 지금 초대 이후의 알림만 대기 중이다(예전 알림에 버튼이 다시 생기지 않게)
   */
  app.get('/api/notifications', async (req, reply) => {
    const me = requireUser(req, reply);
    if (!me) return;
    const rows = await db
      .select({
        n: notifications,
        actorName: users.name,
        actorAvatar: users.avatarUrl,
        pending: sql<boolean>`exists (
          select 1 from ${teamMembers}
          where ${teamMembers.teamId} = ${notifications.teamId}
            and ${teamMembers.userId} = ${me.id}
            and not ${teamMembers.accepted}
            and ${teamMembers.createdAt} <= ${notifications.createdAt})`,
      })
      .from(notifications)
      .leftJoin(users, eq(users.id, notifications.actorId))
      .where(eq(notifications.userId, me.id))
      .orderBy(desc(notifications.createdAt))
      .limit(PAGE);
    const [count] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(notifications)
      .where(and(eq(notifications.userId, me.id), isNull(notifications.readAt)));
    return {
      unread: count!.n,
      notifications: rows.map(({ n, actorName, actorAvatar, pending }) => ({
        id: n.id,
        kind: n.kind,
        message: n.message,
        link: n.link,
        teamId: n.teamId,
        diagramId: n.diagramId,
        actor: actorName === null ? null : { name: actorName, avatarUrl: actorAvatar },
        read: n.readAt !== null,
        pendingInvite: n.kind === 'TEAM_INVITE' && pending,
        createdAt: n.createdAt.toISOString(),
      })),
    };
  });

  app.post<{ Params: { id: string } }>('/api/notifications/:id/read', async (req, reply) => {
    const me = requireUser(req, reply);
    if (!me) return;
    if (isDiagramId(req.params.id)) {
      await db
        .update(notifications)
        .set({ readAt: new Date() })
        .where(
          and(
            eq(notifications.id, req.params.id),
            eq(notifications.userId, me.id),
            isNull(notifications.readAt),
          ),
        );
    }
    return reply.code(204).send();
  });

  app.post('/api/notifications/read-all', async (req, reply) => {
    const me = requireUser(req, reply);
    if (!me) return;
    await db
      .update(notifications)
      .set({ readAt: new Date() })
      .where(and(eq(notifications.userId, me.id), isNull(notifications.readAt)));
    return reply.code(204).send();
  });
}
