import { and, asc, eq, max, min } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { PAT_DAYS, issuePat } from '../auth/tokens.js';
import { apiTokens, oauthClients, oauthCodes, oauthTokens } from '../db/schema.js';
import { requireUser } from './util.js';

/** 한 사람이 가질 수 있는 개인 토큰 수 */
export const MAX_TOKENS = 20;

const tokenInput = z.object({
  name: z.string().trim().min(1, '토큰 이름을 입력하세요').max(50),
  /** null이면 만료 없음 */
  days: z.union(PAT_DAYS.map((d) => z.literal(d))).nullable(),
});

const tokenView = (t: typeof apiTokens.$inferSelect) => ({
  id: t.id,
  name: t.name,
  createdAt: t.createdAt.toISOString(),
  expiresAt: t.expiresAt?.toISOString() ?? null,
  lastUsedAt: t.lastUsedAt?.toISOString() ?? null,
});

/** AI 연결(MCP): 개인 토큰 발급·폐기, OAuth로 연결한 앱 목록·해제 */
export async function aiRoutes(app: FastifyInstance) {
  const { db } = app.deps;

  app.get('/api/me/ai', async (req, reply) => {
    const me = requireUser(req, reply);
    if (!me) return;
    const tokens = await db
      .select()
      .from(apiTokens)
      .where(eq(apiTokens.userId, me.id))
      .orderBy(asc(apiTokens.createdAt));
    const apps = await db
      .select({
        clientId: oauthClients.id,
        name: oauthClients.name,
        connectedAt: min(oauthTokens.createdAt),
        lastUsedAt: max(oauthTokens.lastUsedAt),
      })
      .from(oauthTokens)
      .innerJoin(oauthClients, eq(oauthClients.id, oauthTokens.clientId))
      .where(eq(oauthTokens.userId, me.id))
      .groupBy(oauthClients.id, oauthClients.name)
      .orderBy(asc(min(oauthTokens.createdAt)));
    return {
      tokens: tokens.map(tokenView),
      apps: apps.map((a) => ({
        clientId: a.clientId,
        name: a.name,
        connectedAt: a.connectedAt!.toISOString(),
        lastUsedAt: a.lastUsedAt?.toISOString() ?? null,
      })),
    };
  });

  app.post('/api/me/ai/tokens', async (req, reply) => {
    const me = requireUser(req, reply);
    if (!me) return;
    const parsed = tokenInput.safeParse(req.body ?? {});
    if (!parsed.success)
      return reply.code(400).send({ error: 'INVALID', message: parsed.error.issues[0]!.message });
    const count = await db.$count(apiTokens, eq(apiTokens.userId, me.id));
    if (count >= MAX_TOKENS)
      return reply.code(409).send({
        error: 'TOO_MANY_TOKENS',
        message: `토큰은 ${MAX_TOKENS}개까지 만들 수 있습니다. 쓰지 않는 토큰을 폐기하세요.`,
      });
    const { token, row } = await issuePat(db, me.id, parsed.data.name, parsed.data.days);
    return reply.code(201).send({ token, item: tokenView(row) });
  });

  app.delete<{ Params: { id: string } }>('/api/me/ai/tokens/:id', async (req, reply) => {
    const me = requireUser(req, reply);
    if (!me) return;
    if (!z.uuid().safeParse(req.params.id).success)
      return reply.code(404).send({ error: 'NOT_FOUND', message: '토큰이 없습니다.' });
    const deleted = await db
      .delete(apiTokens)
      .where(and(eq(apiTokens.id, req.params.id), eq(apiTokens.userId, me.id)))
      .returning({ id: apiTokens.id });
    if (!deleted.length)
      return reply.code(404).send({ error: 'NOT_FOUND', message: '토큰이 없습니다.' });
    return reply.code(204).send();
  });

  /** 연결 해제: 이 앱에 준 토큰을 모두 지운다(다시 쓰려면 앱에서 다시 허락) */
  app.delete<{ Params: { clientId: string } }>('/api/me/ai/apps/:clientId', async (req, reply) => {
    const me = requireUser(req, reply);
    if (!me) return;
    const mine = (t: typeof oauthTokens | typeof oauthCodes) =>
      and(eq(t.clientId, req.params.clientId), eq(t.userId, me.id));
    await db.delete(oauthCodes).where(mine(oauthCodes));
    const deleted = await db
      .delete(oauthTokens)
      .where(mine(oauthTokens))
      .returning({ id: oauthTokens.id });
    if (!deleted.length)
      return reply.code(404).send({ error: 'NOT_FOUND', message: '연결된 앱이 없습니다.' });
    return reply.code(204).send();
  });
}
