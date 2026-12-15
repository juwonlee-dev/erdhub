import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { Plugin } from 'vite';
import type { LicenseEntry } from './src/licenses';

const ID = 'virtual:licenses';
/** exceljs가 Node에서만 쓰는 것. 브라우저용 빌드(exceljs.min.js)에는 들어 있지 않다 */
const NODE_ONLY = new Set(['unzipper']);

interface Pkg {
  name: string;
  version: string;
  license?: string;
  author?: string | { name?: string };
  homepage?: string;
  repository?: string | { url?: string };
  dependencies?: Record<string, string>;
}

const readPkg = (dir: string) =>
  JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')) as Pkg;

function findPackage(name: string, from: string): string {
  // '/package.json'까지 붙여 찾는다(string_decoder처럼 Node 내장 모듈과 이름이 같은 패키지도 있다)
  const file = `${name}/package.json`;
  for (const base of createRequire(path.join(from, 'package.json')).resolve.paths(file) ?? [])
    if (existsSync(path.join(base, file))) return realpathSync(path.join(base, name));
  throw new Error(`라이선스를 모으는 중 패키지를 찾지 못했습니다: ${name} (${from})`);
}

/** 패키지에 든 라이선스·NOTICE 전문(저장소에 따라 dist에 두기도 한다) */
function licenseText(dir: string): string {
  for (const d of [dir, path.join(dir, 'dist')]) {
    if (!existsSync(d)) continue;
    const files = readdirSync(d).filter((f) => /^(licen[sc]e|copying|notice)/i.test(f));
    if (files.length)
      return files.map((f) => readFileSync(path.join(d, f), 'utf8').trim()).join('\n\n');
  }
  return '';
}

function repoUrl({ repository, homepage }: Pkg): string | null {
  const raw = typeof repository === 'string' ? repository : repository?.url;
  const github = /^(?:github:)?([\w.-]+\/[\w.-]+)$/.exec(raw ?? '')?.[1];
  const url = github ? `https://github.com/${github}` : raw;
  const web = url
    ?.replace(/^git\+/, '')
    .replace(/^(?:git|ssh):\/\/(?:git@)?/, 'https://')
    .replace(/^git@([^:]+):/, 'https://$1/')
    .replace(/^http:/, 'https:')
    .replace(/\.git$/, '');
  return web?.startsWith('https://') ? web : (homepage ?? null);
}

/** 웹 앱의 운영 의존성 전체(간접 의존성 포함)와 라이선스 전문 */
function collect(root: string): LicenseEntry[] {
  const seen = new Set<string>();
  const found = new Map<string, LicenseEntry>();
  const walk = (dir: string) => {
    for (const name of Object.keys(readPkg(dir).dependencies ?? {})) {
      if (NODE_ONLY.has(name)) continue;
      const at = findPackage(name, dir);
      if (seen.has(at)) continue;
      seen.add(at);
      const pkg = readPkg(at);
      if (!name.startsWith('@erdhub/')) {
        if (!pkg.license) throw new Error(`라이선스 표기가 없는 패키지입니다: ${name}`);
        found.set(`${pkg.name}@${pkg.version}`, {
          name: pkg.name,
          version: pkg.version,
          license: pkg.license,
          author: (typeof pkg.author === 'string' ? pkg.author : pkg.author?.name) ?? null,
          url: repoUrl(pkg),
          text: licenseText(at),
        });
      }
      walk(at);
    }
  };
  walk(root);
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** 오픈소스 라이선스 화면의 목록. 빌드할 때 설치된 패키지에서 모아 빠지는 것이 없게 한다 */
export const licenses: Plugin = {
  name: 'erdhub-licenses',
  resolveId: (id) => (id === ID ? `\0${ID}` : undefined),
  load: (id) =>
    id === `\0${ID}` ? `export default ${JSON.stringify(collect(import.meta.dirname))}` : undefined,
};
