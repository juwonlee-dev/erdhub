import { createHash, randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';

/**
 * 테스트·로컬 E2E용 모의 OIDC 제공자(Google 대신).
 * PKCE(S256)·nonce·클라이언트 비밀번호·리디렉트 URI·코드 1회 사용을 실제처럼 검사한다.
 */
export interface MockUser {
  sub: string;
  email: string;
  email_verified?: boolean;
  name?: string;
  picture?: string;
}

interface PendingCode {
  user: MockUser;
  nonce: string | null;
  challenge: string;
  redirectUri: string;
}

const html = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

async function readBody(req: IncomingMessage): Promise<string> {
  let body = '';
  for await (const chunk of req) body += chunk;
  return body;
}

export async function startMockOidc(opts: {
  clientId: string;
  clientSecret: string;
  port?: number;
  /** 들을 주소(기본 127.0.0.1). 발급자 주소는 늘 http://127.0.0.1:포트 */
  host?: string;
}) {
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(publicKey)), kid: 'mock', alg: 'RS256', use: 'sig' };
  const codes = new Map<string, PendingCode>();
  let nextUser: MockUser | null = null;
  let issuer = '';

  const server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', issuer);
      const json = (status: number, body: unknown) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(body));
      };

      if (url.pathname === '/.well-known/openid-configuration') {
        return json(200, {
          issuer,
          authorization_endpoint: `${issuer}/authorize`,
          token_endpoint: `${issuer}/token`,
          jwks_uri: `${issuer}/jwks`,
          response_types_supported: ['code'],
          subject_types_supported: ['public'],
          id_token_signing_alg_values_supported: ['RS256'],
          code_challenge_methods_supported: ['S256'],
          token_endpoint_auth_methods_supported: ['client_secret_basic', 'client_secret_post'],
        });
      }
      if (url.pathname === '/jwks') return json(200, { keys: [jwk] });

      if (url.pathname === '/authorize') {
        const params =
          req.method === 'POST' ? new URLSearchParams(await readBody(req)) : url.searchParams;
        if (
          params.get('client_id') !== opts.clientId ||
          params.get('response_type') !== 'code' ||
          params.get('code_challenge_method') !== 'S256' ||
          !params.get('code_challenge') ||
          !params.get('redirect_uri')
        ) {
          return json(400, { error: 'invalid_request' });
        }
        let user = nextUser;
        if (req.method === 'POST') {
          const email = params.get('email') ?? '';
          user = {
            sub: `sub-${email}`,
            email,
            email_verified: true,
            name: params.get('name') ?? '',
          };
        }
        if (!user) {
          // 브라우저 E2E용 간단한 로그인 화면
          const hidden = [...params]
            .map(([k, v]) => `<input type="hidden" name="${html(k)}" value="${html(v)}">`)
            .join('');
          res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
          return res.end(
            `<!doctype html><title>Mock Google</title><form method="post" action="/authorize">${hidden}` +
              `<label>이메일 <input name="email" value="tester@example.com"></label>` +
              `<label>이름 <input name="name" value="테스터"></label>` +
              `<button>로그인</button></form>`,
          );
        }
        const code = randomBytes(16).toString('hex');
        codes.set(code, {
          user,
          nonce: params.get('nonce'),
          challenge: params.get('code_challenge')!,
          redirectUri: params.get('redirect_uri')!,
        });
        const back = new URL(params.get('redirect_uri')!);
        back.searchParams.set('code', code);
        if (params.get('state')) back.searchParams.set('state', params.get('state')!);
        res.writeHead(302, { location: back.href });
        return res.end();
      }

      if (url.pathname === '/token' && req.method === 'POST') {
        const body = new URLSearchParams(await readBody(req));
        let id = body.get('client_id');
        let secret = body.get('client_secret');
        const basic = req.headers.authorization?.match(/^Basic (.+)$/)?.[1];
        if (basic) {
          const [u, p] = Buffer.from(basic, 'base64').toString().split(':');
          id = decodeURIComponent(u ?? '');
          secret = decodeURIComponent(p ?? '');
        }
        if (id !== opts.clientId || secret !== opts.clientSecret) {
          return json(401, { error: 'invalid_client' });
        }
        const pending = codes.get(body.get('code') ?? '');
        codes.delete(body.get('code') ?? '');
        const verifier = body.get('code_verifier') ?? '';
        const challenge = createHash('sha256').update(verifier).digest('base64url');
        if (
          !pending ||
          pending.redirectUri !== body.get('redirect_uri') ||
          pending.challenge !== challenge
        ) {
          return json(400, { error: 'invalid_grant' });
        }
        const { sub, ...claims } = pending.user;
        const idToken = await new SignJWT({
          ...claims,
          ...(pending.nonce ? { nonce: pending.nonce } : {}),
        })
          .setProtectedHeader({ alg: 'RS256', kid: 'mock' })
          .setIssuer(issuer)
          .setAudience(opts.clientId)
          .setSubject(sub)
          .setIssuedAt()
          .setExpirationTime('5m')
          .sign(privateKey);
        return json(200, {
          access_token: 'mock',
          token_type: 'Bearer',
          expires_in: 300,
          id_token: idToken,
        });
      }
      json(404, { error: 'not_found' });
    })().catch((err: unknown) => {
      res.writeHead(500);
      res.end(String(err));
    });
  });

  await new Promise<void>((r) => server.listen(opts.port ?? 0, opts.host ?? '127.0.0.1', r));
  issuer = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    issuer,
    /** 다음 /authorize 요청을 이 사용자로 바로 승인(null이면 로그인 화면 표시) */
    setNextUser(u: MockUser | null) {
      nextUser = u;
    },
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}
