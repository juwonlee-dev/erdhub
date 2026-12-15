import { createHash, randomBytes } from 'node:crypto';
import { and, eq, gt } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { hashToken, issueOAuthTokens, ACCESS_TTL } from '../auth/tokens.js';
import { oauthClients, oauthCodes, oauthTokens, users } from '../db/schema.js';
import { publicOrigin } from '../origin.js';
import { requireUser } from './util.js';

/**
 * OAuth 2.1 인가 서버(MCP 클라이언트용).
 * - 공개 클라이언트 + PKCE(S256)만, 동적 클라이언트 등록(RFC 7591)
 * - 동의 화면은 웹(/oauth/authorize)이 그리고, 검증·코드 발급은 여기서 한다
 */
export const SCOPE = 'erd';
const CODE_TTL = 10 * 60 * 1000;
const PKCE = /^[A-Za-z0-9\-._~]{43,128}$/;

export const authorizePath = '/oauth/authorize';
export const mcpPath = '/mcp';

type Query = Record<string, string | undefined>;

/** 등록할 수 있는 돌아갈 주소: https, 이 컴퓨터(loopback)의 http, 앱 전용 스킴(cursor:// 등) */
export function isValidRedirectUri(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.hash) return false;
  if (url.protocol === 'https:') return true;
  if (url.protocol === 'http:') return ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  return !['javascript:', 'data:', 'file:', 'blob:', 'vbscript:', 'about:'].includes(url.protocol);
}

const base64url = (b: Buffer) => b.toString('base64url');
export const s256 = (verifier: string) => base64url(createHash('sha256').update(verifier).digest());

export async function oauthRoutes(app: FastifyInstance) {
  const { db } = app.deps;
  const originOf = (req: FastifyRequest) => publicOrigin(app.opts, req.protocol, req.headers.host);

  /* ───── 메타데이터 ───── */

  app.get('/.well-known/oauth-authorization-server', async (req) => {
    const origin = originOf(req);
    return {
      issuer: origin,
      authorization_endpoint: `${origin}${authorizePath}`,
      token_endpoint: `${origin}/api/oauth/token`,
      registration_endpoint: `${origin}/api/oauth/register`,
      scopes_supported: [SCOPE],
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      token_endpoint_auth_methods_supported: ['none'],
      code_challenge_methods_supported: ['S256'],
      authorization_response_iss_parameter_supported: true,
    };
  });

  const resourceMetadata = async (req: FastifyRequest) => {
    const origin = originOf(req);
    return {
      resource: `${origin}${mcpPath}`,
      authorization_servers: [origin],
      scopes_supported: [SCOPE],
      bearer_methods_supported: ['header'],
      resource_name: 'ERDHub MCP',
    };
  };
  app.get('/.well-known/oauth-protected-resource', resourceMetadata);
  app.get(`/.well-known/oauth-protected-resource${mcpPath}`, resourceMetadata);

  /* ───── 동적 클라이언트 등록 ───── */

  app.post<{ Body: Record<string, unknown> | undefined }>(
    '/api/oauth/register',
    { config: { rateLimit: { max: 20, timeWindow: 60_000 } } },
    async (req, reply) => {
      const body = req.body ?? {};
      const fail = (error: string, description: string) =>
        reply.code(400).send({ error, error_description: description });
      const uris = body.redirect_uris;
      if (!Array.isArray(uris) || uris.length === 0 || uris.length > 10)
        return fail('invalid_redirect_uri', 'redirect_uris가 필요합니다(1~10개).');
      if (!uris.every((u): u is string => typeof u === 'string' && isValidRedirectUri(u)))
        return fail(
          'invalid_redirect_uri',
          'redirect_uris는 https, 이 컴퓨터의 http, 또는 앱 전용 주소여야 합니다.',
        );
      const grants = body.grant_types;
      if (
        grants !== undefined &&
        (!Array.isArray(grants) ||
          grants.some((g) => g !== 'authorization_code' && g !== 'refresh_token'))
      )
        return fail('invalid_client_metadata', 'authorization_code·refresh_token만 지원합니다.');
      const name =
        typeof body.client_name === 'string' && body.client_name.trim()
          ? body.client_name.trim().slice(0, 100)
          : 'MCP 클라이언트';

      const id = `erdhub_client_${randomBytes(16).toString('base64url')}`;
      const [client] = await db
        .insert(oauthClients)
        .values({ id, name, redirectUris: uris })
        .returning();
      return reply.code(201).send({
        client_id: id,
        client_id_issued_at: Math.floor(client!.createdAt.getTime() / 1000),
        client_name: name,
        redirect_uris: uris,
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
        scope: SCOPE,
      });
    },
  );

  /* ───── 인가(동의 화면) ───── */

  /** 인가 요청 검사. 문제가 있으면 돌아갈 주소로 보내지 않고 화면에 알린다(오픈 리다이렉트 방지) */
  async function checkAuthorize(q: Query) {
    const bad = (message: string) => ({ ok: false as const, message });
    if (!q.client_id) return bad('client_id가 없습니다.');
    const [client] = await db.select().from(oauthClients).where(eq(oauthClients.id, q.client_id));
    if (!client) return bad('등록되지 않은 앱입니다. 앱에서 연결을 다시 시도하세요.');
    const redirectUri =
      q.redirect_uri ?? (client.redirectUris.length === 1 ? client.redirectUris[0] : undefined);
    if (!redirectUri || !client.redirectUris.includes(redirectUri))
      return bad('앱에 등록된 돌아갈 주소(redirect_uri)와 다릅니다.');
    if (q.response_type !== 'code') return bad('response_type은 code여야 합니다.');
    if (q.code_challenge_method !== 'S256' || !q.code_challenge || !PKCE.test(q.code_challenge))
      return bad('PKCE(code_challenge, S256)가 필요합니다.');
    if (q.scope && q.scope.split(' ').some((s) => s && s !== SCOPE))
      return bad(`지원하지 않는 권한(scope)입니다. ${SCOPE}만 쓸 수 있습니다.`);
    return {
      ok: true as const,
      client,
      redirectUri,
      challenge: q.code_challenge,
      state: q.state,
      resource: q.resource ?? null,
    };
  }

  const invalid = (reply: FastifyReply, message: string) =>
    reply.code(400).send({ error: 'INVALID_REQUEST', message });

  /** 동의 화면에 보일 정보 */
  app.get<{ Querystring: Query }>('/api/oauth/authorize', async (req, reply) => {
    if (!requireUser(req, reply)) return;
    const check = await checkAuthorize(req.query);
    if (!check.ok) return invalid(reply, check.message);
    const target = new URL(check.redirectUri);
    return {
      client: {
        name: check.client.name,
        redirect: target.protocol === 'https:' ? target.host : target.protocol + '//' + target.host,
      },
    };
  });

  /** 허락·거부 → 앱으로 돌아갈 주소 */
  app.post<{ Body: Query & { approve?: boolean } }>('/api/oauth/authorize', async (req, reply) => {
    const me = requireUser(req, reply);
    if (!me) return;
    const { approve, ...q } = req.body ?? {};
    const check = await checkAuthorize(q);
    if (!check.ok) return invalid(reply, check.message);

    const back = new URL(check.redirectUri);
    if (approve === true) {
      const code = randomBytes(32).toString('base64url');
      await db.insert(oauthCodes).values({
        codeHash: hashToken(code),
        clientId: check.client.id,
        userId: me.id,
        redirectUri: check.redirectUri,
        codeChallenge: check.challenge,
        resource: check.resource,
        expiresAt: new Date(Date.now() + CODE_TTL),
      });
      back.searchParams.set('code', code);
    } else {
      back.searchParams.set('error', 'access_denied');
    }
    if (check.state !== undefined) back.searchParams.set('state', check.state);
    back.searchParams.set('iss', originOf(req));
    return { redirect: back.href };
  });

  /* ───── 토큰 ───── */

  app.post<{ Body: Query | undefined }>(
    '/api/oauth/token',
    { config: { rateLimit: { max: 60, timeWindow: 60_000 } } },
    async (req, reply) => {
      reply.header('cache-control', 'no-store').header('pragma', 'no-cache');
      const b = req.body ?? {};
      const fail = (error: string, description: string, status = 400) =>
        reply.code(status).send({ error, error_description: description });
      const grant = (tokens: { access: string; refresh: string }) => ({
        access_token: tokens.access,
        token_type: 'Bearer',
        expires_in: ACCESS_TTL / 1000,
        refresh_token: tokens.refresh,
        scope: SCOPE,
      });
      if (!b.client_id) return fail('invalid_request', 'client_id가 필요합니다.');

      if (b.grant_type === 'authorization_code') {
        if (!b.code || !b.code_verifier)
          return fail('invalid_request', 'code와 code_verifier가 필요합니다.');
        // 한 번만 쓸 수 있게 꺼내면서 지운다
        const [code] = await db
          .delete(oauthCodes)
          .where(eq(oauthCodes.codeHash, hashToken(b.code)))
          .returning();
        if (!code || code.expiresAt.getTime() < Date.now())
          return fail('invalid_grant', '인가 코드가 없거나 만료되었습니다.');
        if (code.clientId !== b.client_id)
          return fail('invalid_grant', '다른 앱에 발급된 코드입니다.');
        if (b.redirect_uri !== undefined && b.redirect_uri !== code.redirectUri)
          return fail('invalid_grant', 'redirect_uri가 인가 요청과 다릅니다.');
        if (s256(b.code_verifier) !== code.codeChallenge)
          return fail('invalid_grant', 'code_verifier가 맞지 않습니다.');
        const tokens = await issueOAuthTokens(db, { clientId: code.clientId, userId: code.userId });
        return grant(tokens);
      }

      if (b.grant_type === 'refresh_token') {
        if (!b.refresh_token) return fail('invalid_request', 'refresh_token이 필요합니다.');
        const [row] = await db
          .select({ id: oauthTokens.id, clientId: oauthTokens.clientId, user: users })
          .from(oauthTokens)
          .innerJoin(users, eq(users.id, oauthTokens.userId))
          .where(
            and(
              eq(oauthTokens.refreshHash, hashToken(b.refresh_token)),
              gt(oauthTokens.refreshExpiresAt, new Date()),
            ),
          );
        if (!row || row.clientId !== b.client_id || row.user.suspendedAt)
          return fail('invalid_grant', '리프레시 토큰이 없거나 만료되었습니다.');
        const tokens = await issueOAuthTokens(
          db,
          { clientId: row.clientId, userId: row.user.id },
          row.id,
        );
        return grant(tokens);
      }

      return fail('unsupported_grant_type', 'authorization_code·refresh_token만 지원합니다.');
    },
  );
}
