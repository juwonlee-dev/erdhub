// 로컬 E2E: OIDC_ISSUER=http://127.0.0.1:4010 으로 서버를 띄우면 Google 대신 이 서버로 로그인한다
import { startMockOidc } from './mock-oidc.js';

const mock = await startMockOidc({
  clientId: process.env.GOOGLE_CLIENT_ID ?? 'mock-client',
  clientSecret: process.env.GOOGLE_CLIENT_SECRET ?? 'mock-secret',
  port: Number(process.env.MOCK_OIDC_PORT ?? 4010),
  // 컨테이너 안에서 띄울 때는 0.0.0.0(운영 구성 리허설용)
  ...(process.env.MOCK_OIDC_HOST ? { host: process.env.MOCK_OIDC_HOST } : {}),
});
console.log(`모의 OIDC 서버: ${mock.issuer}`);
