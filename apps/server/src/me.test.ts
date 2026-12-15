import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app.js';
import { sessions, userIdentities, users } from './db/schema.js';
import { createHarness, WEB_ORIGIN, type Harness } from './testing/harness.js';

let h: Harness;
let session: string;
let other: string;
beforeAll(async () => {
  h = await createHarness();
  session = (
    await h.login({
      sub: 's1',
      email: 'lee@example.com',
      email_verified: true,
      name: '이',
      picture: 'https://p/1',
    })
  ).session!;
  other = (await h.login({ sub: 's2', email: 'park@example.com', email_verified: true })).session!;
});
afterAll(async () => {
  await h?.close();
});

function req(
  method: 'GET' | 'PATCH' | 'DELETE',
  url: string,
  opts: { payload?: unknown; as?: string; origin?: string | null } = {},
) {
  return h.app.inject({
    method,
    url,
    cookies: { erdhub_session: opts.as ?? session },
    headers: opts.origin === null ? {} : { origin: opts.origin ?? WEB_ORIGIN },
    ...(opts.payload === undefined ? {} : { payload: opts.payload as string }),
  });
}

describe('프로필 수정', () => {
  it('공개 ID(소문자로 정규화)·이름·소개·휠 모드를 바꾼다', async () => {
    const res = await req('PATCH', '/api/me', {
      payload: { publicId: ' Lee_Dev ', name: ' 이개발 ', about: '안녕하세요', wheelMode: 'ZOOM' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().user).toMatchObject({
      publicId: 'lee_dev',
      name: '이개발',
      about: '안녕하세요',
      wheelMode: 'ZOOM',
    });
  });

  it.each([
    [{ publicId: 'ab' }, 'publicId'],
    [{ publicId: '-abc' }, 'publicId'],
    [{ publicId: 'settings' }, 'publicId'],
    [{ name: '  ' }, 'name'],
    [{ wheelMode: 'FAST' }, 'wheelMode'],
    [{ about: 'x'.repeat(501) }, 'about'],
  ])('잘못된 값은 400: %j', async (payload, field) => {
    const res = await req('PATCH', '/api/me', { payload });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ error: 'INVALID', field });
  });

  it('모르는 필드(email 등)는 받지 않는다', async () => {
    expect((await req('PATCH', '/api/me', { payload: { email: 'x@y.z' } })).statusCode).toBe(400);
  });

  it('다른 사람이 쓰는 공개 ID는 409', async () => {
    const res = await req('PATCH', '/api/me', { payload: { publicId: 'park' } });
    expect(res.statusCode).toBe(409);
    expect(res.json().field).toBe('publicId');
  });

  it('로그인하지 않으면 401, 다른 사이트 Origin이면 403', async () => {
    const anon = await h.app.inject({
      method: 'PATCH',
      url: '/api/me',
      headers: { origin: WEB_ORIGIN },
      payload: {},
    });
    expect(anon.statusCode).toBe(401);
    expect(
      (await req('PATCH', '/api/me', { payload: {}, origin: 'https://evil.com' })).statusCode,
    ).toBe(403);
    expect((await req('PATCH', '/api/me', { payload: {}, origin: null })).statusCode).toBe(403);
  });
});

describe('공개 프로필', () => {
  it('공개 ID로 조회(대소문자 무시), 이메일은 노출하지 않는다', async () => {
    const res = await h.app.inject({ method: 'GET', url: '/api/users/LEE_DEV' });
    expect(res.statusCode).toBe(200);
    expect(res.json().user).toEqual({
      publicId: 'lee_dev',
      name: '이개발',
      about: '안녕하세요',
      avatarUrl: 'https://p/1',
      createdAt: expect.any(String),
    });
    expect((await h.app.inject({ method: 'GET', url: '/api/users/nobody' })).statusCode).toBe(404);
  });
});

describe('탈퇴', () => {
  it('확인용 ID가 다르면 거부', async () => {
    const res = await req('DELETE', '/api/me', { payload: { confirmPublicId: 'park' } });
    expect(res.statusCode).toBe(400);
  });

  it('탈퇴하면 계정·모든 세션·로그인 수단이 삭제되고, 다른 사용자는 영향 없음', async () => {
    const second = (await h.login({ sub: 's1', email: 'lee@example.com', email_verified: true }))
      .session!;
    const [lee] = await h.db.select().from(users).where(eq(users.publicId, 'lee_dev'));

    const res = await req('DELETE', '/api/me', { payload: { confirmPublicId: 'lee_dev' } });
    expect(res.statusCode).toBe(204);
    expect(res.cookies.find((c) => c.name === 'erdhub_session')?.value).toBe('');

    expect(await h.db.select().from(users).where(eq(users.id, lee!.id))).toHaveLength(0);
    expect(await h.db.select().from(sessions).where(eq(sessions.userId, lee!.id))).toHaveLength(0);
    expect(
      await h.db.select().from(userIdentities).where(eq(userIdentities.userId, lee!.id)),
    ).toHaveLength(0);
    // 다른 기기의 세션도 끊김
    expect((await req('GET', '/api/me', { as: second })).json().user).toBeNull();
    expect((await req('GET', '/api/me', { as: other })).json().user.publicId).toBe('park');
  });

  it('같은 Google 계정으로 다시 로그인하면 새 계정으로 시작', async () => {
    const { session: fresh } = await h.login({
      sub: 's1',
      email: 'lee@example.com',
      email_verified: true,
      name: '이',
    });
    expect((await req('GET', '/api/me', { as: fresh! })).json().user).toMatchObject({
      publicId: 'lee',
      about: '',
      wheelMode: 'SCROLL',
    });
  });
});

describe('헬스 체크', () => {
  it('DB가 살아 있으면 200', async () => {
    expect((await h.app.inject({ method: 'GET', url: '/api/health' })).json()).toEqual({
      status: 'ok',
      db: 'ok',
    });
  });

  it('DB에 연결할 수 없으면 503', async () => {
    const app = buildApp(
      { db: h.db, idp: h.app.deps.idp, checkDb: () => Promise.reject(new Error('down')) },
      { webOrigin: WEB_ORIGIN, cookieSecret: 'x'.repeat(32), redirectUri: `${WEB_ORIGIN}/cb` },
    );
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ status: 'error', db: 'error' });
    await app.close();
  });
});
