// 운영 빌드: src/index.ts를 dist/index.js 하나로 묶는다.
// 워크스페이스 패키지(@erdhub/domain·sql)는 TS 소스라 번들에 넣고,
// 서버 의존성(yjs 등)은 node_modules에서 읽게 둔다(yjs가 두 벌 로드되면 문서가 깨진다)
import { rmSync } from 'node:fs';
import { build } from 'esbuild';
import pkg from './package.json' with { type: 'json' };

rmSync('dist', { recursive: true, force: true });
await build({
  entryPoints: ['src/index.ts'],
  outfile: 'dist/index.js',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  sourcemap: true,
  external: Object.keys(pkg.dependencies),
  logLevel: 'warning',
});
