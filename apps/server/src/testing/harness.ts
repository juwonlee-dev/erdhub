import { randomBytes } from 'node:crypto';
import postgres from 'postgres';
import { buildApp } from '../app.js';
import { oidcProvider } from '../auth/oidc.js';
import { createDb, runMigrations } from '../db/index.js';
import type { PaymentProvider } from '../billing/providers/types.js';
import type { SendMail } from '../mail.js';
import { startMockOidc, type MockUser } from './mock-oidc.js';

/** 테스트용 관리자 접속(새 DB를 만들 권한 필요). CI에서는 TEST_DATABASE_URL로 지정 */
const ADMIN_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://erdhub:erdhub@localhost:5433/postgres';

export const WEB_ORIGIN = 'http://localhost:5173';
const REDIRECT_URI = `${WEB_ORIGIN}/api/auth/callback`;
export const EXTRA_ORIGIN = 'http://erd.example:8083';

/** 테스트 파일마다 빈 DB·모의 OIDC를 따로 만든다 */
export async function createHarness(
  opts: {
    rateLimit?: number | false;
    providers?: PaymentProvider[];
    clock?: () => Date;
    sendMail?: SendMail;
  } = {},
) {
  const name = `erdhub_test_${randomBytes(4).toString('hex')}`;
  const admin = postgres(ADMIN_URL, { max: 1, onnotice: () => {} });
  await admin.unsafe(`CREATE DATABASE ${name}`);
  const url = new URL(ADMIN_URL);
  url.pathname = `/${name}`;
  const { db, client } = createDb(url.href, { max: 5 });
  await runMigrations(db);

  const oidc = await startMockOidc({ clientId: 'test-client', clientSecret: 'test-secret' });
  const app = buildApp(
    {
      db,
      idp: oidcProvider({
        name: 'google',
        issuer: oidc.issuer,
        clientId: 'test-client',
        clientSecret: 'test-secret',
        redirectUri: REDIRECT_URI,
      }),
      checkDb: async () => {
        await client`select 1`;
      },
      ...(opts.providers ? { providers: opts.providers } : {}),
      ...(opts.clock ? { clock: opts.clock } : {}),
      ...(opts.sendMail ? { sendMail: opts.sendMail } : {}),
    },
    {
      webOrigin: WEB_ORIGIN,
      extraOrigins: [EXTRA_ORIGIN],
      cookieSecret: 'x'.repeat(32),
      redirectUri: REDIRECT_URI,
      adminEmails: ['boss@example.com'],
      ...(opts.rateLimit !== undefined ? { rateLimit: opts.rateLimit } : {}),
    },
  );
  await app.ready();

  const cookieOf = (res: { cookies: { name: string; value: string }[] }, cookieName: string) =>
    res.cookies.find((c) => c.name === cookieName)?.value;

  /** 모의 제공자로 로그인 전체 흐름을 거치고 세션 쿠키·최종 리다이렉트를 돌려준다 */
  async function login(user: MockUser, returnTo = '/', host?: string) {
    const start = await app.inject({
      method: 'GET',
      url: `/api/auth/login?returnTo=${encodeURIComponent(returnTo)}`,
      ...(host ? { headers: { host } } : {}),
    });
    const flow = cookieOf(start, 'erdhub_oauth')!;
    oidc.setNextUser(user);
    const authorize = await fetch(start.headers.location!, { redirect: 'manual' });
    const back = new URL(authorize.headers.get('location')!);
    const res = await app.inject({
      method: 'GET',
      url: `/api/auth/callback${back.search}`,
      cookies: { erdhub_oauth: flow },
    });
    return {
      res,
      session: cookieOf(res, 'erdhub_session'),
      location: res.headers.location,
      redirectUri: new URL(start.headers.location!).searchParams.get('redirect_uri'),
    };
  }

  return {
    app,
    db,
    client,
    oidc,
    login,
    cookieOf,
    async close() {
      await app.close();
      await oidc.close();
      await client.end();
      await admin.unsafe(`DROP DATABASE ${name} WITH (FORCE)`);
      await admin.end();
    },
  };
}

export type Harness = Awaited<ReturnType<typeof createHarness>>;
