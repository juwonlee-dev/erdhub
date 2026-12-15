import { and, eq, ne } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { SESSION_COOKIE, type SessionUser } from '../auth/session.js';
import { PUBLIC_ID, RESERVED_PUBLIC_IDS } from '../auth/users.js';
import { WHEEL_MODES, users } from '../db/schema.js';
import { requireUser } from './util.js';

export function meView(u: SessionUser, isAdmin: boolean) {
  return {
    id: u.id,
    publicId: u.publicId,
    name: u.name,
    email: u.email,
    about: u.about,
    avatarUrl: u.avatarUrl,
    wheelMode: u.wheelMode,
    isAdmin,
    createdAt: u.createdAt.toISOString(),
  };
}

const profilePatch = z
  .object({
    publicId: z
      .string()
      .trim()
      .toLowerCase()
      .regex(PUBLIC_ID, '영문 소문자·숫자·-·_ 3~30자, 첫 글자는 영문 소문자나 숫자')
      .refine((v) => !RESERVED_PUBLIC_IDS.has(v), '사용할 수 없는 ID입니다'),
    name: z.string().trim().min(1, '이름을 입력하세요').max(50),
    about: z.string().max(500),
    wheelMode: z.enum(WHEEL_MODES),
  })
  .partial()
  .strict();

export async function meRoutes(app: FastifyInstance) {
  const { db } = app.deps;

  const view = (u: SessionUser) => meView(u, app.isAdmin(u));

  app.get('/api/me', async (req) => ({
    user: req.user ? view(req.user) : null,
    /** 결제를 열었는지(요금제·구독 메뉴를 보일지). 로그인하지 않아도 알 수 있다 */
    billing: app.billing.enabled,
  }));

  app.patch('/api/me', async (req, reply) => {
    const me = requireUser(req, reply);
    if (!me) return;
    const parsed = profilePatch.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({
        error: 'INVALID',
        message: parsed.error.issues[0]!.message,
        field: parsed.error.issues[0]!.path[0],
      });
    }
    const patch = parsed.data;
    if (patch.publicId && patch.publicId !== me.publicId) {
      const [taken] = await db
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.publicId, patch.publicId), ne(users.id, me.id)));
      if (taken) {
        return reply.code(409).send({
          error: 'PUBLIC_ID_TAKEN',
          message: '이미 사용 중인 ID입니다.',
          field: 'publicId',
        });
      }
    }
    const [user] = await db.update(users).set(patch).where(eq(users.id, me.id)).returning();
    return { user: view(user!) };
  });

  /**
   * 탈퇴. 실수 방지를 위해 공개 ID를 다시 입력받는다.
   * 세션·로그인 수단·소유 ERD(문서·공유 포함)는 DB에서 함께 삭제(cascade)된다.
   * (팀이 생기는 M8에서 팀 소유권 처리를 이 경로에 추가)
   */
  app.delete<{ Body: { confirmPublicId?: string } }>('/api/me', async (req, reply) => {
    const me = requireUser(req, reply);
    if (!me) return;
    if (req.body?.confirmPublicId !== me.publicId) {
      return reply
        .code(400)
        .send({ error: 'CONFIRM_MISMATCH', message: '확인용 ID가 일치하지 않습니다.' });
    }
    const blocked = await app.billing.mustCancelFirst({ payerId: me.id });
    if (blocked) return reply.code(409).send({ error: 'SUBSCRIBED', message: blocked });
    await app.billing.endAll({ payerId: me.id });
    await db.delete(users).where(eq(users.id, me.id));
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return reply.code(204).send();
  });
}
