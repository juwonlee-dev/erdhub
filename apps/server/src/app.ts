import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import Fastify, { type FastifyError, type FastifyReply } from 'fastify';
import type { IdentityProvider } from './auth/oidc.js';
import { SESSION_COOKIE, SESSION_TTL, validateSession, type SessionUser } from './auth/session.js';
import { userOfBearer } from './auth/tokens.js';
import { createPlans, type Plans } from './billing/plans.js';
import type { PaymentProvider } from './billing/providers/types.js';
import { createBilling, type Billing } from './billing/subscriptions.js';
import type { Db } from './db/index.js';
import { createCollab, type Collab } from './diagrams/collab.js';
import { registerIdempotency } from './idempotency.js';
import { mcpRoutes } from './mcp/route.js';
import { adminRoutes } from './routes/admin.js';
import { aiRoutes } from './routes/ai.js';
import { authRoutes } from './routes/auth.js';
import { billingRoutes, WEBHOOK_PREFIX } from './routes/billing.js';
import { libraryRoutes } from './routes/library.js';
import { diagramRoutes } from './routes/diagrams.js';
import { discussionRoutes } from './routes/discussion.js';
import { meRoutes } from './routes/me.js';
import { notificationRoutes } from './routes/notifications.js';
import { mcpPath, oauthRoutes } from './routes/oauth.js';
import { teamRoutes } from './routes/teams.js';
import { userRoutes } from './routes/users.js';
import { isAllowedOrigin } from './origin.js';
import { createMail, type Mailer, type SendMail } from './mail.js';
import { createOps, type Ops } from './ops.js';
import { createSettings, type Settings } from './settings.js';

export interface AppDeps {
  db: Db;
  idp: IdentityProvider;
  /** DB에 연결할 수 있으면 resolve, 아니면 reject */
  checkDb: () => Promise<void>;
  /** 켜진 결제 모듈(없으면 결제를 열지 않은 것) */
  providers?: PaymentProvider[];
  /** 메일 보내기(없으면 앱 안의 알림만) */
  sendMail?: SendMail;
  /** 결제 기간 계산용 시계(테스트에서 시간을 옮긴다) */
  clock?: () => Date;
}

export interface AppOptions {
  webOrigin: string;
  /** webOrigin 외에 변경 요청·실시간 연결을 허용할 웹 주소 */
  extraOrigins?: string[];
  cookieSecret: string;
  /** 콜백 주소. 이 주소의 프로토콜이 https면 쿠키에 Secure를 붙인다 */
  redirectUri: string;
  /** 빌링키 암호화 키 */
  billingSecret?: string;
  /** 항상 관리자인 이메일(소문자) */
  adminEmails?: string[];
  /** 사용자(없으면 IP)별 1분 요청 한도. false면 끈다 */
  rateLimit?: number | false;
  logger?: boolean;
}

declare module 'fastify' {
  interface FastifyRequest {
    user: SessionUser | null;
    /** 이 요청의 로그인 세션 id(관리자 기기 목록의 "이 기기" 표시) */
    sessionId: string | null;
  }
  interface FastifyInstance {
    opts: Required<AppOptions> & { secureCookies: boolean };
    deps: AppDeps;
    setSessionCookie(reply: FastifyReply, token: string, maxAgeMs: number): void;
    isAdmin(user: Pick<SessionUser, 'email'>): boolean;
    collab: Collab;
    settings: Settings;
    plans: Plans;
    billing: Billing;
    mail: Mailer;
    ops: Ops;
  }
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const MAINTENANCE_OPEN = ['/api/health', '/api/me', '/api/auth', '/api/settings'];

/**
 * 쿠키를 쓰지 않는 주소(MCP·OAuth 토큰·클라이언트 등록·메타데이터): 다른 출처의 요청도 받고 CORS를 연다.
 * /mcp는 Bearer 토큰으로만 인증하므로 다른 사이트가 사용자 쿠키를 빌려 쓸 수 없다
 */
const OPEN_PATHS = [mcpPath, '/api/oauth/token', '/api/oauth/register'];
const pathOf = (url: string) => url.split('?')[0]!;
const isOpenPath = (path: string) => OPEN_PATHS.includes(path) || path.startsWith('/.well-known/');
const BEARER = /^Bearer\s+(\S+)$/i;

export function buildApp(deps: AppDeps, options: AppOptions) {
  const app = Fastify({ logger: options.logger ?? false, trustProxy: true });
  const secureCookies = new URL(options.redirectUri).protocol === 'https:';

  app.decorate('opts', {
    logger: false,
    adminEmails: [],
    extraOrigins: [],
    rateLimit: 600,
    billingSecret: '',
    ...options,
    secureCookies,
  });
  const admins = new Set(options.adminEmails ?? []);
  app.decorate('isAdmin', (user: Pick<SessionUser, 'email'>) =>
    admins.has(user.email.toLowerCase()),
  );
  app.decorate('deps', deps);
  app.decorate('setSessionCookie', (reply: FastifyReply, token: string, maxAgeMs: number) => {
    reply.setCookie(SESSION_COOKIE, token, {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      secure: secureCookies,
      maxAge: Math.floor(maxAgeMs / 1000),
    });
  });
  app.decorateRequest('user', null);
  app.decorateRequest('sessionId', null);

  app.register(cookie, { secret: options.cookieSecret });
  // OAuth 토큰 요청은 폼 형식(application/x-www-form-urlencoded)
  app.addContentTypeParser(
    'application/x-www-form-urlencoded',
    { parseAs: 'string' },
    (_req, body, done) => done(null, Object.fromEntries(new URLSearchParams(body as string))),
  );
  app.decorate('settings', createSettings(deps.db));
  app.decorate('plans', createPlans(deps.db, app.settings));
  app.decorate('mail', createMail(app));
  app.decorate('billing', createBilling(app));
  app.decorate('ops', createOps(app));
  app.addHook('onReady', () => app.settings.load());
  app.decorate('collab', createCollab(app));

  // API 응답 보안 헤더(HTML은 웹 서버·프록시가 따로 붙인다)
  app.addHook('onSend', async (_req, reply) => {
    reply.header('x-content-type-options', 'nosniff');
    reply.header('referrer-policy', 'same-origin');
    reply.header('x-frame-options', 'DENY');
    reply.header('content-security-policy', "default-src 'none'; frame-ancestors 'none'");
    reply.header('cross-origin-resource-policy', 'same-origin');
  });

  app.addHook('onRequest', async (req, reply) => {
    if (!isOpenPath(pathOf(req.url))) return;
    reply.header('access-control-allow-origin', '*');
    reply.header('access-control-expose-headers', 'WWW-Authenticate, Mcp-Session-Id');
    if (req.method === 'OPTIONS') {
      return reply
        .code(204)
        .header('access-control-allow-methods', 'GET, POST, DELETE, OPTIONS')
        .header(
          'access-control-allow-headers',
          'Authorization, Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-ID',
        )
        .header('access-control-max-age', '86400')
        .send();
    }
  });

  // 다른 사이트에서 보낸 변경 요청 차단(SameSite 쿠키와 함께 CSRF 방어)
  app.addHook('onRequest', async (req, reply) => {
    const path = pathOf(req.url);
    if (SAFE_METHODS.has(req.method) || isOpenPath(path) || path.startsWith(WEBHOOK_PREFIX)) return;
    if (!isAllowedOrigin(options, req.headers.origin)) {
      return reply
        .code(403)
        .send({ error: 'FORBIDDEN_ORIGIN', message: '허용되지 않은 요청입니다.' });
    }
  });

  app.addHook('preHandler', async (req, reply) => {
    // MCP는 Bearer 토큰만(쿠키 무시)
    if (pathOf(req.url) === mcpPath) {
      const bearer = BEARER.exec(req.headers.authorization ?? '')?.[1];
      if (bearer) req.user = await userOfBearer(deps.db, bearer);
      return;
    }
    const token = req.cookies[SESSION_COOKIE];
    if (!token) return;
    const result = await validateSession(deps.db, token, req.ip);
    if (!result) {
      reply.clearCookie(SESSION_COOKIE, { path: '/' });
      return;
    }
    req.user = result.user;
    req.sessionId = result.sessionId;
    if (result.renewedUntil) app.setSessionCookie(reply, token, SESSION_TTL);
  });

  // 점검 중에는 관리자만. 로그인·내 정보·공개 설정은 열어 둔다(점검 화면과 관리자 로그인용)
  app.addHook('preHandler', async (req, reply) => {
    const { on, message } = app.settings.maintenance;
    if (!on || (req.user && app.isAdmin(req.user))) return;
    const path = pathOf(req.url);
    if (MAINTENANCE_OPEN.some((p) => path === p || path.startsWith(`${p}/`))) return;
    return reply.code(503).send({
      error: 'MAINTENANCE',
      message: message || '서비스 점검 중입니다. 잠시 뒤에 다시 접속해 주세요.',
    });
  });

  registerIdempotency(app);

  // 레이트 리밋: 로그인했으면 사용자, 아니면 IP 단위. 라우트별로 config.rateLimit으로 더 좁힌다
  const limit = app.opts.rateLimit;
  app.register(rateLimit, {
    global: limit !== false,
    max: limit === false ? 1_000_000 : limit,
    timeWindow: 60_000,
    hook: 'preHandler',
    keyGenerator: (req) => (req.user ? `u:${req.user.id}` : `ip:${req.ip}`),
    errorResponseBuilder: (_req, ctx) => ({
      statusCode: 429,
      error: 'RATE_LIMITED',
      message: `요청이 너무 많습니다. ${Math.ceil(ctx.ttl / 1000)}초 뒤에 다시 시도하세요.`,
    }),
  });

  // 서버 오류는 내부 내용(SQL 등)을 숨기고 기록만 한다. 4xx(입력 오류·429)는 그대로
  app.setErrorHandler((err: FastifyError, req, reply) => {
    const status = err.statusCode ?? 500;
    if (status < 500) return reply.code(status).send(err);
    req.log.error(err);
    app.ops.countError();
    return reply.code(status).send({
      error: 'SERVER_ERROR',
      message: '서버 오류가 발생했습니다. 잠시 뒤에 다시 시도하세요.',
    });
  });

  app.get('/api/settings', async () => ({
    maintenance: app.settings.maintenance,
  }));

  app.get('/api/health', async (_req, reply) => {
    try {
      await deps.checkDb();
      return { status: 'ok', db: 'ok' };
    } catch (err) {
      app.log.error(err, 'DB health check failed');
      return reply.code(503).send({ status: 'error', db: 'error' });
    }
  });

  app.register(authRoutes);
  app.register(meRoutes);
  app.register(userRoutes);
  app.register(diagramRoutes);
  app.register(teamRoutes);
  app.register(discussionRoutes);
  app.register(notificationRoutes);
  app.register(libraryRoutes);
  app.register(adminRoutes);
  app.register(billingRoutes);
  app.register(oauthRoutes);
  app.register(aiRoutes);
  app.register(mcpRoutes);
  return app;
}
