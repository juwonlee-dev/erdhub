import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sessionIdOf } from './auth/session.js';
import { sessions, userIdentities, users } from './db/schema.js';
import { createHarness, EXTRA_ORIGIN, type Harness } from './testing/harness.js';

let h: Harness;
beforeAll(async () => {
  h = await createHarness();
});
afterAll(async () => {
  await h?.close();
});

const kim = {
  sub: 'g-1',
  email: 'Kim.Dev+erd@example.com',
  email_verified: true,
  name: '김개발',
  picture: 'https://img/1',
};
const me = (session?: string) =>
  h.app.inject({
    method: 'GET',
    url: '/api/me',
    cookies: session ? { erdhub_session: session } : {},
  });

describe('Google 로그인(모의 OIDC)', () => {
  it('처음 로그인하면 계정이 생기고 원래 가려던 곳으로 돌아간다', async () => {
    const { res, session, location } = await h.login(kim, '/settings?tab=1');
    expect(res.statusCode).toBe(302);
    expect(location).toBe('/settings?tab=1');
    expect(session).toBeTruthy();
    const body = (await me(session)).json();
    expect(body.user).toMatchObject({
      publicId: 'kimdeverd',
      name: '김개발',
      email: 'Kim.Dev+erd@example.com',
      avatarUrl: 'https://img/1',
      wheelMode: 'SCROLL',
    });
  });

  it('추가 허용 주소로 들어온 로그인은 그 주소의 콜백을 쓰고, 모르는 주소는 기본 콜백', async () => {
    const ext = await h.login(kim, '/', 'erd.example:8083');
    expect(ext.redirectUri).toBe(`${EXTRA_ORIGIN}/api/auth/callback`);
    expect(ext.session).toBeTruthy();
    const other = await h.login(kim, '/', 'evil.example');
    expect(other.redirectUri).toBe('http://localhost:5173/api/auth/callback');
  });

  it('세션 쿠키는 httpOnly·SameSite=Lax이고 DB에는 해시만 저장', async () => {
    const { res, session } = await h.login(kim);
    const c = res.cookies.find((x) => x.name === 'erdhub_session')!;
    expect(c).toMatchObject({ httpOnly: true, sameSite: 'Lax', path: '/' });
    const rows = await h.db.select().from(sessions);
    expect(rows.some((r) => r.id === session)).toBe(false);
    expect(rows.every((r) => /^[0-9a-f]{64}$/.test(r.id))).toBe(true);
  });

  it('다시 로그인하면 같은 계정, 사용자가 바꾼 이름은 유지하고 사진만 갱신', async () => {
    const first = await h.login(kim);
    await h.app.inject({
      method: 'PATCH',
      url: '/api/me',
      headers: { origin: 'http://localhost:5173' },
      cookies: { erdhub_session: first.session! },
      payload: { name: '바꾼 이름' },
    });
    const again = await h.login({ ...kim, name: '계정의 새 이름', picture: 'https://img/2' });
    expect((await me(again.session)).json().user).toMatchObject({
      name: '바꾼 이름',
      avatarUrl: 'https://img/2',
    });
    expect(await h.db.select().from(users)).toHaveLength(1);
  });

  it('공개 ID가 겹치면 번호를 붙이고 예약어는 피한다', async () => {
    const a = await h.login({ sub: 'g-2', email: 'kimdeverd@other.com', email_verified: true });
    const b = await h.login({ sub: 'g-3', email: 'admin@x.com', email_verified: true });
    const c = await h.login({ sub: 'g-4', email: 'a@x.com', email_verified: true });
    expect((await me(a.session)).json().user.publicId).toBe('kimdeverd2');
    expect((await me(b.session)).json().user.publicId).toBe('admin2');
    expect((await me(c.session)).json().user).toMatchObject({ publicId: 'usera', name: 'a' });
  });

  it('외부 주소로는 돌아가지 않는다(오픈 리다이렉트 방지)', async () => {
    for (const evil of ['//evil.com', 'https://evil.com', '/\\evil.com']) {
      expect((await h.login(kim, evil)).location).toBe('/');
    }
  });

  it('이메일 미인증 계정은 거부', async () => {
    const r = await h.login({ sub: 'g-9', email: 'x@y.com', email_verified: false });
    expect(r.location).toBe('/login?error=unverified');
    expect(r.session).toBeUndefined();
  });

  it('진행 쿠키가 없거나 위조·state 불일치·사용자 취소면 실패', async () => {
    const start = await h.app.inject({ method: 'GET', url: '/api/auth/login' });
    const flow = h.cookieOf(start, 'erdhub_oauth')!;
    h.oidc.setNextUser(kim);
    const back = new URL(
      (await fetch(start.headers.location!, { redirect: 'manual' })).headers.get('location')!,
    );
    const callback = (search: string, cookies: Record<string, string>) =>
      h.app.inject({ method: 'GET', url: `/api/auth/callback${search}`, cookies });

    expect((await callback(back.search, {})).headers.location).toBe('/login?error=expired');
    expect((await callback(back.search, { erdhub_oauth: 'forged' })).headers.location).toBe(
      '/login?error=expired',
    );
    const wrongState = back.search.replace(/state=[^&]+/, 'state=other');
    expect((await callback(wrongState, { erdhub_oauth: flow })).headers.location).toBe(
      '/login?error=failed',
    );
    expect((await callback('?error=access_denied', { erdhub_oauth: flow })).headers.location).toBe(
      '/login?error=cancelled',
    );
    // 올바른 요청은 성공, 같은 코드를 다시 쓰면 실패
    expect((await callback(back.search, { erdhub_oauth: flow })).headers.location).toBe('/');
    expect((await callback(back.search, { erdhub_oauth: flow })).headers.location).toBe(
      '/login?error=failed',
    );
  });

  it('로그아웃하면 세션이 사라진다', async () => {
    const { session } = await h.login(kim);
    const out = await h.app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { origin: 'http://localhost:5173' },
      cookies: { erdhub_session: session! },
    });
    expect(out.statusCode).toBe(204);
    expect((await me(session)).json().user).toBeNull();
  });

  it('만료된 세션은 거부·삭제, 만료가 가까우면 연장', async () => {
    const a = await h.login(kim);
    const b = await h.login(kim);
    const [ra, rb] = await h.db
      .select()
      .from(sessions)
      .orderBy(sessions.createdAt)
      .then((r) => r.slice(-2));
    await h.db
      .update(sessions)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(sessions.id, ra!.id));
    await h.db
      .update(sessions)
      .set({ expiresAt: new Date(Date.now() + 24 * 3600 * 1000) })
      .where(eq(sessions.id, rb!.id));

    const expired = await me(a.session);
    expect(expired.json().user).toBeNull();
    expect(expired.cookies.find((c) => c.name === 'erdhub_session')?.value).toBe('');
    expect(await h.db.select().from(sessions).where(eq(sessions.id, ra!.id))).toHaveLength(0);

    const renewed = await me(b.session);
    expect(renewed.json().user).not.toBeNull();
    expect(renewed.cookies.find((c) => c.name === 'erdhub_session')?.maxAge).toBe(30 * 24 * 3600);
    const [after] = await h.db.select().from(sessions).where(eq(sessions.id, rb!.id));
    expect(after!.expiresAt.getTime()).toBeGreaterThan(Date.now() + 29 * 24 * 3600 * 1000);
  });

  it('로그인한 뒤 접속 IP가 바뀌면 세션에 최근 IP를 기록한다', async () => {
    const { session } = await h.login(kim);
    const from = async (ip: string) => {
      await h.app.inject({
        method: 'GET',
        url: '/api/me',
        cookies: { erdhub_session: session! },
        headers: { 'x-forwarded-for': ip },
      });
      const [row] = await h.db
        .select()
        .from(sessions)
        .where(eq(sessions.id, sessionIdOf(session!)));
      return row!.ip;
    };
    expect(await from('203.0.113.7')).toBe('203.0.113.7');
    expect(await from('198.51.100.9')).toBe('198.51.100.9');
  });

  it('ADMIN_EMAILS의 계정만 관리자(대소문자 무시), 프로필 수정으로 바꿀 수 없다', async () => {
    const boss = await h.login({ sub: 'g-boss', email: 'Boss@Example.com', email_verified: true });
    expect((await me(boss.session)).json().user.isAdmin).toBe(true);
    const normal = await h.login(kim);
    expect((await me(normal.session)).json().user.isAdmin).toBe(false);
    const tryEscalate = await h.app.inject({
      method: 'PATCH',
      url: '/api/me',
      headers: { origin: 'http://localhost:5173' },
      cookies: { erdhub_session: normal.session! },
      payload: { isAdmin: true },
    });
    expect(tryEscalate.statusCode).toBe(400);
  });

  it('Google 이메일이 바뀌면 로그인할 때 반영(관리자 판정도 최신 이메일 기준)', async () => {
    const r = await h.login({ ...kim, sub: 'g-move', email: 'old@example.com' });
    expect((await me(r.session)).json().user.isAdmin).toBe(false);
    const again = await h.login({ ...kim, sub: 'g-move', email: 'boss@example.com' });
    expect((await me(again.session)).json().user).toMatchObject({
      email: 'boss@example.com',
      isAdmin: true,
    });
  });

  it('로그인 수단은 user_identities에 연결된다', async () => {
    const rows = await h.db.select().from(userIdentities).where(eq(userIdentities.subject, 'g-1'));
    expect(rows).toEqual([expect.objectContaining({ provider: 'google', email: kim.email })]);
  });
});
