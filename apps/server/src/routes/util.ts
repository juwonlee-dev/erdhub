import type { FastifyReply, FastifyRequest } from 'fastify';
import type { SessionUser } from '../auth/session.js';

export function requireUser(req: FastifyRequest, reply: FastifyReply): SessionUser | null {
  if (!req.user) {
    void reply.code(401).send({ error: 'UNAUTHORIZED', message: '로그인이 필요합니다.' });
    return null;
  }
  return req.user;
}

/** 로그인 후 돌아갈 주소: 같은 사이트의 경로만 허용(오픈 리다이렉트 방지) */
export function safeReturnTo(value: unknown): string {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//')) return '/';
  if (value.includes('\\') || /[\r\n]/.test(value)) return '/';
  return value;
}

/** "@kim"·"kim"은 공개 ID, "@"가 가운데 있으면 이메일 */
export const isEmail = (v: string) => /^[^@\s]+@[^@\s]+$/.test(v);
export const asPublicId = (v: string) => v.replace(/^@/, '');
