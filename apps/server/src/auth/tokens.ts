import { createHash, randomBytes } from 'node:crypto';
import { and, eq, gt, isNull, lt, or } from 'drizzle-orm';
import type { Db } from '../db/index.js';
import { apiTokens, oauthCodes, oauthTokens, users } from '../db/schema.js';
import type { SessionUser } from './session.js';

/**
 * AI 연결(MCP)용 Bearer 토큰. 접두사로 종류를 구분한다.
 * 원문은 발급할 때만 돌려주고 DB에는 SHA-256만 둔다.
 */
export const PAT_PREFIX = 'erdhub_pat_';
const ACCESS_PREFIX = 'erdhub_at_';
const REFRESH_PREFIX = 'erdhub_rt_';

export const ACCESS_TTL = 60 * 60 * 1000;
export const REFRESH_TTL = 30 * 24 * 60 * 60 * 1000;
/** 개인 토큰 만료 선택지(일). 이 밖에 null은 무제한 */
export const PAT_DAYS = [1, 7, 30, 60, 90] as const;
/** 사용 시각은 이 간격으로만 기록(요청마다 쓰지 않게) */
const USED_EVERY = 5 * 60 * 1000;

export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
const newToken = (prefix: string) => prefix + randomBytes(32).toString('base64url');

export async function issuePat(db: Db, userId: string, name: string, days: number | null) {
  const token = newToken(PAT_PREFIX);
  const [row] = await db
    .insert(apiTokens)
    .values({
      userId,
      name,
      tokenHash: hashToken(token),
      expiresAt: days === null ? null : new Date(Date.now() + days * 24 * 60 * 60 * 1000),
    })
    .returning();
  return { token, row: row! };
}

/** 액세스·리프레시 토큰 한 벌을 새로 만든다(id를 주면 그 벌을 갈아 끼운다) */
export async function issueOAuthTokens(
  db: Db,
  grant: { clientId: string; userId: string },
  replaceId?: string,
) {
  const access = newToken(ACCESS_PREFIX);
  const refresh = newToken(REFRESH_PREFIX);
  const now = Date.now();
  const values = {
    accessHash: hashToken(access),
    accessExpiresAt: new Date(now + ACCESS_TTL),
    refreshHash: hashToken(refresh),
    refreshExpiresAt: new Date(now + REFRESH_TTL),
  };
  if (replaceId) await db.update(oauthTokens).set(values).where(eq(oauthTokens.id, replaceId));
  else await db.insert(oauthTokens).values({ ...grant, ...values });
  return { access, refresh };
}

/** Bearer 토큰(개인 토큰 또는 OAuth 액세스 토큰)의 사용자. 만료·정지면 null */
export async function userOfBearer(db: Db, token: string): Promise<SessionUser | null> {
  const hash = hashToken(token);
  const now = new Date();
  if (token.startsWith(PAT_PREFIX)) {
    const [row] = await db
      .select({ user: users, id: apiTokens.id, lastUsedAt: apiTokens.lastUsedAt })
      .from(apiTokens)
      .innerJoin(users, eq(users.id, apiTokens.userId))
      .where(
        and(
          eq(apiTokens.tokenHash, hash),
          or(isNull(apiTokens.expiresAt), gt(apiTokens.expiresAt, now)),
        ),
      );
    if (!row || row.user.suspendedAt) return null;
    if (!row.lastUsedAt || now.getTime() - row.lastUsedAt.getTime() > USED_EVERY)
      await db.update(apiTokens).set({ lastUsedAt: now }).where(eq(apiTokens.id, row.id));
    return row.user;
  }
  if (token.startsWith(ACCESS_PREFIX)) {
    const [row] = await db
      .select({ user: users, id: oauthTokens.id, lastUsedAt: oauthTokens.lastUsedAt })
      .from(oauthTokens)
      .innerJoin(users, eq(users.id, oauthTokens.userId))
      .where(and(eq(oauthTokens.accessHash, hash), gt(oauthTokens.accessExpiresAt, now)));
    if (!row || row.user.suspendedAt) return null;
    if (!row.lastUsedAt || now.getTime() - row.lastUsedAt.getTime() > USED_EVERY)
      await db.update(oauthTokens).set({ lastUsedAt: now }).where(eq(oauthTokens.id, row.id));
    return row.user;
  }
  return null;
}

/** 만료된 개인 토큰·인가 코드·OAuth 토큰 정리 */
export async function deleteExpiredTokens(db: Db): Promise<void> {
  const now = new Date();
  await db.delete(apiTokens).where(lt(apiTokens.expiresAt, now));
  await db.delete(oauthCodes).where(lt(oauthCodes.expiresAt, now));
  await db.delete(oauthTokens).where(lt(oauthTokens.refreshExpiresAt, now));
}
