import * as client from 'openid-client';

/** 로그인 제공자가 확인해 준 사용자 */
export interface Identity {
  provider: string;
  subject: string;
  email: string;
  name: string;
  picture: string | null;
}

export interface LoginChecks {
  state: string;
  nonce: string;
  codeVerifier: string;
}

/** 로그인 제공자. Google 외 제공자를 붙일 때 이 인터페이스만 구현하면 된다 */
export interface IdentityProvider {
  readonly name: string;
  newChecks(): LoginChecks;
  /** redirectUri: 없으면 기본 콜백 주소 */
  authorizationUrl(checks: LoginChecks, redirectUri?: string): Promise<URL>;
  /** 콜백 URL(code·state 포함)을 검증하고 사용자 정보를 돌려준다. 실패하면 예외 */
  exchange(callbackUrl: URL, checks: LoginChecks): Promise<Identity>;
}

export class LoginError extends Error {}

export interface OidcOptions {
  name: string;
  issuer: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

/** OIDC(Authorization Code + PKCE + nonce). 디스커버리는 첫 로그인 때 한 번 */
export function oidcProvider(o: OidcOptions): IdentityProvider {
  let config: Promise<client.Configuration> | undefined;
  const getConfig = () => {
    const issuer = new URL(o.issuer);
    config ??= client
      .discovery(issuer, o.clientId, o.clientSecret, undefined, {
        // 개발·테스트용 모의 서버(http)만 허용
        execute: issuer.protocol === 'http:' ? [client.allowInsecureRequests] : [],
      })
      .catch((err: unknown) => {
        config = undefined;
        throw err;
      });
    return config;
  };

  return {
    name: o.name,
    newChecks: () => ({
      state: client.randomState(),
      nonce: client.randomNonce(),
      codeVerifier: client.randomPKCECodeVerifier(),
    }),
    async authorizationUrl(checks, redirectUri = o.redirectUri) {
      return client.buildAuthorizationUrl(await getConfig(), {
        redirect_uri: redirectUri,
        scope: 'openid email profile',
        code_challenge: await client.calculatePKCECodeChallenge(checks.codeVerifier),
        code_challenge_method: 'S256',
        state: checks.state,
        nonce: checks.nonce,
        prompt: 'select_account',
      });
    },
    async exchange(callbackUrl, checks) {
      const tokens = await client.authorizationCodeGrant(await getConfig(), callbackUrl, {
        pkceCodeVerifier: checks.codeVerifier,
        expectedState: checks.state,
        expectedNonce: checks.nonce,
        idTokenExpected: true,
      });
      const c = tokens.claims()!;
      if (typeof c.email !== 'string' || c.email_verified !== true) {
        throw new LoginError('인증된 이메일이 있는 계정만 사용할 수 있습니다.');
      }
      const name =
        typeof c.name === 'string' && c.name.trim() ? c.name.trim() : c.email.split('@')[0]!;
      return {
        provider: o.name,
        subject: c.sub,
        email: c.email,
        name,
        picture: typeof c.picture === 'string' ? c.picture : null,
      };
    },
  };
}
