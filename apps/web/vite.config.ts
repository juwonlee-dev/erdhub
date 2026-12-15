import react from '@vitejs/plugin-react';
import { defineConfig, type Connect, type Plugin } from 'vite';
import { licenses } from './licenses.ts';

/** /api 밖에서 서버가 답하는 주소: MCP(/mcp)와 OAuth 메타데이터(/.well-known/oauth-*) */
const isServerPath = (url: string) =>
  /^\/mcp(?:$|\?)/.test(url) || url.startsWith('/.well-known/oauth-');

/**
 * 화면(HTML·스크립트) 응답의 보안 헤더. API 응답 헤더는 서버가 붙인다.
 * 다른 사이트가 iframe으로 넣을 수 있는 것은 임베드(/p/)뿐이다(클릭재킹 방지)
 */
const securityHeaders: Connect.NextHandleFunction = (req, res, next) => {
  if (!req.url?.startsWith('/api/') && !isServerPath(req.url ?? '')) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    if (!req.url?.startsWith('/p/')) {
      res.setHeader('X-Frame-Options', 'DENY');
      res.setHeader('Content-Security-Policy', "frame-ancestors 'none'");
    }
  }
  next();
};
const headers: Plugin = {
  name: 'erdhub-security-headers',
  configureServer: (server) => void server.middlewares.use(securityHeaders),
  configurePreviewServer: (server) => void server.middlewares.use(securityHeaders),
};

const API = process.env.API_URL ?? 'http://127.0.0.1:3000';

export default defineConfig({
  plugins: [react(), headers, licenses],
  server: {
    // 모든 IPv4 인터페이스에서 연다(공유기 포트포워딩 외부 8083 → 5173 접속용).
    // 기본값(localhost)은 Windows에서 [::1]에만 열려 127.0.0.1로는 접속되지 않는다.
    // 로그인 쿠키·리디렉트·서버 Origin 검사는 아직 localhost:5173 기준
    host: '0.0.0.0',
    // localhost·IP 외에 접속을 허용할 호스트 이름(DNS 리바인딩 방지 검사)
    allowedHosts: ['ljuwon.kro.kr'],
    port: 5173,
    strictPort: true,
    // 개발 중에는 API를 같은 출처로 프록시 → 쿠키·OAuth 리디렉트가 localhost:5173 하나로 동작
    proxy: {
      // ws: 실시간 협업(/api/collab) 웹소켓도 같은 출처로
      '/api': { target: API, ws: true },
      // AI 연결(MCP)과 OAuth 메타데이터
      '^/mcp(?:$|\\?)': { target: API },
      '/.well-known/oauth-': { target: API },
    },
  },
});
