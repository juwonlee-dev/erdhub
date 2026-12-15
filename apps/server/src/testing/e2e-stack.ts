// 브라우저 협업 E2E용 서버: 전용 DB + 모의 OIDC + API를 한 프로세스로 띄운다.
// `--reset`이면 DB를 새로 만든다(없으면 이어서 써서 "서버 재시작 후 복원"을 확인할 수 있다).
import postgres from 'postgres';
import { buildApp } from '../app.js';
import { oidcProvider } from '../auth/oidc.js';
import { createDb, runMigrations } from '../db/index.js';
import { fakeProvider } from './fake-provider.js';
import { startMockOidc } from './mock-oidc.js';

const ADMIN_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://erdhub:erdhub@localhost:5433/postgres';
const DB_NAME = 'erdhub_e2e';
const PORT = Number(process.env.E2E_API_PORT ?? 3011);
const OIDC_PORT = Number(process.env.E2E_OIDC_PORT ?? 4011);
const WEB_ORIGIN = process.env.E2E_WEB_ORIGIN ?? 'http://127.0.0.1:5180';
const REDIRECT_URI = `${WEB_ORIGIN}/api/auth/callback`;

if (process.argv.includes('--reset')) {
  const admin = postgres(ADMIN_URL, { max: 1, onnotice: () => {} });
  await admin.unsafe(`DROP DATABASE IF EXISTS ${DB_NAME} WITH (FORCE)`);
  await admin.unsafe(`CREATE DATABASE ${DB_NAME}`);
  await admin.end();
}

const url = new URL(ADMIN_URL);
url.pathname = `/${DB_NAME}`;
const { db, client } = createDb(url.href);
await runMigrations(db);

const oidc = await startMockOidc({
  clientId: 'e2e-client',
  clientSecret: 'e2e-secret',
  port: OIDC_PORT,
});
const app = buildApp(
  {
    db,
    idp: oidcProvider({
      name: 'google',
      issuer: oidc.issuer,
      clientId: 'e2e-client',
      clientSecret: 'e2e-secret',
      redirectUri: REDIRECT_URI,
    }),
    checkDb: async () => {
      await client`select 1`;
    },
    providers: [fakeProvider().provider],
  },
  {
    webOrigin: WEB_ORIGIN,
    cookieSecret: 'e'.repeat(32),
    redirectUri: REDIRECT_URI,
    adminEmails: ['admin@example.com'],
  },
);
await app.listen({ port: PORT, host: '127.0.0.1' });
console.log(`E2E 서버 준비: ${PORT}`);
