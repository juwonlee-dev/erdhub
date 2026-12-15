import { and, eq, like, or } from 'drizzle-orm';
import type { Db } from '../db/index.js';
import { userIdentities, users } from '../db/schema.js';
import type { Identity } from './oidc.js';

export const PUBLIC_ID = /^[a-z0-9][a-z0-9_-]{2,29}$/;

/** 라우트·시스템 이름과 겹치는 공개 ID */
export const RESERVED_PUBLIC_IDS = new Set([
  'admin',
  'api',
  'app',
  'about',
  'erdhub',
  'help',
  'library',
  'login',
  'logout',
  'me',
  'new',
  'null',
  'root',
  'settings',
  'support',
  'system',
  'team',
  'teams',
  'undefined',
  'user',
  'users',
]);

/** 이메일 앞부분으로 공개 ID 후보를 만든다 */
export function publicIdBase(email: string): string {
  let base = email
    .split('@')[0]!
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '')
    .replace(/^[_-]+/, '')
    .slice(0, 24);
  if (base.length < 3) base = `user${base}`;
  return base;
}

async function uniquePublicId(db: Pick<Db, 'select'>, base: string): Promise<string> {
  const taken = new Set(
    (
      await db
        .select({ id: users.publicId })
        .from(users)
        .where(or(eq(users.publicId, base), like(users.publicId, `${base}%`)))
    ).map((r) => r.id),
  );
  for (let n = 1; ; n++) {
    const candidate = n === 1 ? base : `${base}${n}`;
    if (!taken.has(candidate) && !RESERVED_PUBLIC_IDS.has(candidate)) return candidate;
  }
}

/** 로그인한 제공자 계정에 연결된 사용자를 찾거나 새로 만든다 */
export async function findOrCreateUser(db: Db, identity: Identity) {
  return db.transaction(async (tx) => {
    const [linked] = await tx
      .select({ userId: userIdentities.userId })
      .from(userIdentities)
      .where(
        and(
          eq(userIdentities.provider, identity.provider),
          eq(userIdentities.subject, identity.subject),
        ),
      );
    if (linked) {
      await tx
        .update(userIdentities)
        .set({ email: identity.email })
        .where(
          and(
            eq(userIdentities.provider, identity.provider),
            eq(userIdentities.subject, identity.subject),
          ),
        );
      // 이름·소개 등 사용자가 고친 값은 덮어쓰지 않고, 이메일·사진만 Google 값으로 갱신
      const [user] = await tx
        .update(users)
        .set({ email: identity.email, avatarUrl: identity.picture, lastLoginAt: new Date() })
        .where(eq(users.id, linked.userId))
        .returning();
      return { user: user!, created: false };
    }
    const publicId = await uniquePublicId(tx, publicIdBase(identity.email));
    const [user] = await tx
      .insert(users)
      .values({
        publicId,
        name: identity.name,
        email: identity.email,
        avatarUrl: identity.picture,
        lastLoginAt: new Date(),
      })
      .returning();
    await tx.insert(userIdentities).values({
      provider: identity.provider,
      subject: identity.subject,
      userId: user!.id,
      email: identity.email,
    });
    return { user: user!, created: true };
  });
}
