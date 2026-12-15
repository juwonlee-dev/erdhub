import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { users } from '../db/schema.js';

export async function userRoutes(app: FastifyInstance) {
  const { db } = app.deps;

  /** 공개 프로필. 이메일은 공개하지 않는다 */
  app.get<{ Params: { publicId: string } }>('/api/users/:publicId', async (req, reply) => {
    const [u] = await db
      .select()
      .from(users)
      .where(eq(users.publicId, req.params.publicId.toLowerCase()));
    if (!u)
      return reply.code(404).send({ error: 'NOT_FOUND', message: '사용자를 찾을 수 없습니다.' });
    return {
      user: {
        publicId: u.publicId,
        name: u.name,
        about: u.about,
        avatarUrl: u.avatarUrl,
        createdAt: u.createdAt.toISOString(),
      },
    };
  });
}
