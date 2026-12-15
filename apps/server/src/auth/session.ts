import { createHash, randomBytes } from 'node:crypto';
import { eq, lt } from 'drizzle-orm';
import type { Db } from '../db/index.js';
import { sessions, users } from '../db/schema.js';

export const SESSION_COOKIE = 'erdhub_session';
const DAY = 24 * 60 * 60 * 1000;
export const SESSION_TTL = 30 * DAY;
/** 남은 기간이 이보다 짧으면 사용할 때 만료를 연장(자주 쓰는 사람은 계속 로그인 유지) */
const RENEW_WITHIN = 15 * DAY;
/** 마지막 사용 시각은 이 간격으로만 갱신(요청마다 쓰지 않게) */
const SEEN_EVERY = 5 * 60 * 1000;

const hash = (token: string) => createHash('sha256').update(token).digest('hex');

export type SessionUser = typeof users.$inferSelect;

export async function createSession(
  db: Db,
  userId: string,
  meta: { userAgent?: string | undefined; ip?: string | undefined },
): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  await db.insert(sessions).values({
    id: hash(token),
    userId,
    expiresAt: new Date(Date.now() + SESSION_TTL),
    userAgent: meta.userAgent ?? null,
    ip: meta.ip ?? null,
  });
  return token;
}

/** 세션 id(토큰의 해시). 관리자 기기 목록에서 기기를 가리킬 때 쓴다 */
export const sessionIdOf = hash;

/** 유효하면 사용자와 (연장했다면) 새 만료 시각을 돌려준다. 정지된 사용자는 null. ip를 주면 바뀌었을 때 기록한다 */
export async function validateSession(
  db: Db,
  token: string,
  ip?: string,
): Promise<{ user: SessionUser; sessionId: string; renewedUntil: Date | null } | null> {
  const id = hash(token);
  const [row] = await db
    .select({
      user: users,
      expiresAt: sessions.expiresAt,
      lastSeenAt: sessions.lastSeenAt,
      ip: sessions.ip,
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(eq(sessions.id, id));
  if (!row || row.user.suspendedAt) return null;
  const now = Date.now();
  if (row.expiresAt.getTime() <= now) {
    await db.delete(sessions).where(eq(sessions.id, id));
    return null;
  }
  const renew = row.expiresAt.getTime() - now < RENEW_WITHIN;
  const seen = now - row.lastSeenAt.getTime() > SEEN_EVERY;
  const moved = ip !== undefined && ip !== row.ip;
  const expiresAt = renew ? new Date(now + SESSION_TTL) : null;
  if (renew || seen || moved) {
    await db
      .update(sessions)
      .set({
        lastSeenAt: new Date(now),
        ...(expiresAt ? { expiresAt } : {}),
        ...(moved ? { ip } : {}),
      })
      .where(eq(sessions.id, id));
  }
  return { user: row.user, sessionId: id, renewedUntil: expiresAt };
}

export async function deleteSession(db: Db, token: string): Promise<void> {
  await db.delete(sessions).where(eq(sessions.id, hash(token)));
}

export async function deleteExpiredSessions(db: Db): Promise<void> {
  await db.delete(sessions).where(lt(sessions.expiresAt, new Date()));
}
