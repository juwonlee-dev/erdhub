import { lt } from 'drizzle-orm';
import { buildApp } from './app.js';
import { oidcProvider } from './auth/oidc.js';
import { deleteExpiredSessions } from './auth/session.js';
import { deleteExpiredTokens } from './auth/tokens.js';
import { providersFrom } from './billing/providers/index.js';
import { loadConfig } from './config.js';
import { createDb, runMigrations } from './db/index.js';
import { auditLog } from './db/schema.js';
import { smtpFrom } from './mail.js';

const config = loadConfig();
const { db, client } = createDb(config.DATABASE_URL);
await runMigrations(db);

const sendMail = smtpFrom(config);
const app = buildApp(
  {
    db,
    idp: oidcProvider({
      name: 'google',
      issuer: config.OIDC_ISSUER,
      clientId: config.GOOGLE_CLIENT_ID,
      clientSecret: config.GOOGLE_CLIENT_SECRET,
      redirectUri: config.GOOGLE_REDIRECT_URI,
    }),
    checkDb: async () => {
      await client`select 1`;
    },
    providers: providersFrom(config),
    ...(sendMail ? { sendMail } : {}),
  },
  {
    webOrigin: config.WEB_ORIGIN,
    extraOrigins: config.EXTRA_WEB_ORIGINS,
    cookieSecret: config.SESSION_SECRET,
    redirectUri: config.GOOGLE_REDIRECT_URI,
    adminEmails: config.ADMIN_EMAILS,
    billingSecret: config.BILLING_SECRET,
    logger: true,
  },
);

const cleanup = setInterval(
  () =>
    void Promise.all([
      deleteExpiredSessions(db),
      deleteExpiredTokens(db),
      // 관리자 처리 기록은 1년 보관(개인정보처리방침)
      db.delete(auditLog).where(lt(auditLog.createdAt, new Date(Date.now() - 365 * 86_400_000))),
      app.billing.purge(),
    ]).catch((err) => app.log.error(err)),
  60 * 60 * 1000,
);

const billing = setInterval(
  () => void app.billing.run().catch((err) => app.log.error(err)),
  60 * 1000,
);

const ops = setInterval(
  () => void app.ops.check().catch((err) => app.log.error(err)),
  5 * 60 * 1000,
);

async function shutdown() {
  clearInterval(cleanup);
  clearInterval(billing);
  clearInterval(ops);
  await app.close();
  await client.end({ timeout: 5 });
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

await app.listen({ port: config.PORT, host: '0.0.0.0' });
