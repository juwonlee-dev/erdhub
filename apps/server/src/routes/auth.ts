import type { FastifyInstance } from 'fastify';
import { LoginError, type LoginChecks } from '../auth/oidc.js';
import { SESSION_COOKIE, SESSION_TTL, createSession, deleteSession } from '../auth/session.js';
import { findOrCreateUser } from '../auth/users.js';
import { safeReturnTo } from './util.js';

const FLOW_COOKIE = 'erdhub_oauth';
const FLOW_PATH = '/api/auth';

interface Flow extends LoginChecks {
  returnTo: string;
  /** 이 로그인에 쓴 콜백 주소(외부 주소로 접속했으면 그 주소) */
  redirectUri?: string;
}

export async function authRoutes(app: FastifyInstance) {
  const { db, idp } = app.deps;
  const { secureCookies, redirectUri, extraOrigins } = app.opts;

  /** 추가 허용 주소(EXTRA_WEB_ORIGINS)로 들어온 로그인은 그 주소의 콜백을 쓴다(제공자에 등록돼 있어야 함) */
  const redirectFor = (protocol: string, host: string | undefined) => {
    const origin = `${protocol}://${host}`;
    return extraOrigins.includes(origin) ? `${origin}${FLOW_PATH}/callback` : redirectUri;
  };

  /** 로그인 시작: 검증값을 서명 쿠키에 담고 제공자로 보낸다 */
  app.get<{ Querystring: { returnTo?: string } }>('/api/auth/login', async (req, reply) => {
    const flow: Flow = {
      ...idp.newChecks(),
      returnTo: safeReturnTo(req.query.returnTo),
      redirectUri: redirectFor(req.protocol, req.headers.host),
    };
    const url = await idp.authorizationUrl(flow, flow.redirectUri);
    reply.setCookie(FLOW_COOKIE, Buffer.from(JSON.stringify(flow)).toString('base64url'), {
      path: FLOW_PATH,
      httpOnly: true,
      sameSite: 'lax',
      secure: secureCookies,
      maxAge: 600,
      signed: true,
    });
    return reply.redirect(url.href);
  });

  app.get('/api/auth/callback', async (req, reply) => {
    const fail = (code: string) => {
      reply.clearCookie(FLOW_COOKIE, { path: FLOW_PATH });
      return reply.redirect(`/login?error=${code}`);
    };
    const raw = req.cookies[FLOW_COOKIE];
    const unsigned = raw ? req.unsignCookie(raw) : null;
    if (!unsigned?.valid || !unsigned.value) return fail('expired');
    const flow = JSON.parse(Buffer.from(unsigned.value, 'base64url').toString()) as Flow;

    const query = new URL(req.url, 'http://x').search;
    if (new URLSearchParams(query).has('error')) return fail('cancelled');

    let identity;
    try {
      identity = await idp.exchange(new URL(`${flow.redirectUri ?? redirectUri}${query}`), flow);
    } catch (err) {
      req.log.warn({ err }, 'login failed');
      return fail(err instanceof LoginError ? 'unverified' : 'failed');
    }
    const { user } = await findOrCreateUser(db, identity);
    if (user.suspendedAt) return fail('suspended');
    const token = await createSession(db, user.id, {
      userAgent: req.headers['user-agent'],
      ip: req.ip,
    });
    reply.clearCookie(FLOW_COOKIE, { path: FLOW_PATH });
    app.setSessionCookie(reply, token, SESSION_TTL);
    return reply.redirect(flow.returnTo);
  });

  app.post('/api/auth/logout', async (req, reply) => {
    const token = req.cookies[SESSION_COOKIE];
    if (token) await deleteSession(db, token);
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return reply.code(204).send();
  });
}
