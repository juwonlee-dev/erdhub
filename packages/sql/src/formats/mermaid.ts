import type { DiagramData } from '@erdhub/domain';
import type { ImportResult } from '../import-ddl.js';
import {
  build,
  crowsFoot,
  endOf,
  fkColumnIds,
  identOf,
  type RawEntity,
  type RawRelation,
} from './common.js';

/** Mermaid erDiagram(.md 안의 ```mermaid 블록 또는 본문 그대로) */
export function exportMermaid(data: DiagramData): string {
  const fks = fkColumnIds(data);
  const ids = new Map(data.entities.map((e) => [e.id, identOf(e.pName)]));
  const out = ['```mermaid', 'erDiagram'];
  for (const e of data.entities) {
    const alias = e.name && e.name !== e.pName ? `["${e.name.replaceAll('"', "'")}"]` : '';
    out.push(`  ${ids.get(e.id)}${alias} {`);
    for (const c of e.columns) {
      // 타입은 공백·쉼표를 쓸 수 없어 DECIMAL(10,2) → DECIMAL(10_2)
      const type = (c.type || 'string').replace(/\s+/g, '_').replaceAll(',', '_');
      const keys = [c.pk && 'PK', fks.has(c.id) && 'FK', c.unique && 'UK'].filter(Boolean);
      const note = c.name && c.name !== c.pName ? ` "${c.name.replaceAll('"', "'")}"` : '';
      out.push(`    ${type} ${identOf(c.pName)}${keys.length ? ` ${keys.join(', ')}` : ''}${note}`);
    }
    out.push('  }');
  }
  for (const r of data.relations) {
    out.push(`  ${ids.get(r.parentId)} ${crowsFoot(r)} ${ids.get(r.childId)} : ""`);
  }
  out.push('```', '');
  return out.join('\n');
}

const WORDS: Record<string, string> = {
  'zero or one': 'o|',
  'one or zero': 'o|',
  'zero or more': 'o{',
  'zero or many': 'o{',
  'many(0)': 'o{',
  '0+': 'o{',
  'one or more': '|{',
  'one or many': '|{',
  'many(1)': '|{',
  '1+': '|{',
  'only one': '||',
  '1': '||',
};

export function importMermaid(text: string): ImportResult {
  const warnings: string[] = [];
  // 마크다운이면 mermaid 블록만, 아니면 전체
  const blocks = [...text.matchAll(/```\s*mermaid\s*\n([\s\S]*?)```/g)].map((m) => m[1]!);
  const src = (blocks.length ? blocks.join('\n') : text).replace(/%%.*$/gm, '');
  if (!/\berDiagram\b/.test(src)) throw new Error('erDiagram을 찾지 못했습니다.');

  const entities = new Map<string, RawEntity>();
  const entity = (key: string, name?: string) => {
    let e = entities.get(key);
    if (!e) entities.set(key, (e = { key, pName: key, columns: [] }));
    if (name) e.name = name;
    return e;
  };
  const rels: RawRelation[] = [];
  const lines = src.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.trim();
    // 엔티티 블록: "name["별칭"] {" 뒤로 "}"까지(한 줄에 이어 써도 된다)
    const head = /^([\p{L}\p{N}_-]+|"[^"]+")(?:\s*\[\s*"?([^"\]]*)"?\s*\])?\s*\{(.*)$/u.exec(line);
    if (head) {
      const e = entity(head[1]!.replace(/"/g, ''), head[2]);
      let body = head[3]!;
      while (!body.includes('}') && i + 1 < lines.length) body += `\n${lines[++i]}`;
      for (const attr of body
        .slice(0, body.includes('}') ? body.indexOf('}') : undefined)
        .split('\n')) {
        const a = /^\s*([^\s]+)\s+([^\s"]+)((?:\s+(?:PK|FK|UK)\s*,?)*)\s*(?:"([^"]*)")?/i.exec(
          attr,
        );
        if (!a) continue;
        const keys = (a[3] ?? '').toUpperCase();
        e.columns.push({
          pName: a[2]!,
          ...(a[4] ? { name: a[4] } : {}),
          type: a[1]!.replace(/\((\d+)_(\d+)\)$/, '($1,$2)'),
          pk: keys.includes('PK'),
          fk: keys.includes('FK'),
          unique: keys.includes('UK'),
        });
      }
      continue;
    }
    // A ||--o{ B : label   또는   A one or more to zero or many B : label
    const sym =
      /^([\p{L}\p{N}_-]+|"[^"]+")\s+([|}{o]{2})(--|\.\.)([|}{o]{2})\s+([\p{L}\p{N}_-]+|"[^"]+")/u.exec(
        line,
      );
    const word =
      sym ??
      (() => {
        const w =
          /^([\p{L}\p{N}_-]+)\s+(.+?)\s+(to|optionally to)\s+(.+?)\s+([\p{L}\p{N}_-]+)\s*(?::|$)/u.exec(
            line,
          );
        if (!w || !WORDS[w[2]!.toLowerCase()] || !WORDS[w[4]!.toLowerCase()]) return null;
        return [
          '',
          w[1]!,
          WORDS[w[2]!.toLowerCase()]!,
          w[3] === 'to' ? '--' : '..',
          WORDS[w[4]!.toLowerCase()]!,
          w[5]!,
        ];
      })();
    if (!word) {
      if (/^[\p{L}\p{N}_-]+$/u.test(line) && line !== 'erDiagram') entity(line);
      continue;
    }
    const [, aRaw, aSym, dash, bSym, bRaw] = word as string[];
    const a = aRaw!.replace(/"/g, '');
    const b = bRaw!.replace(/"/g, '');
    entity(a);
    entity(b);
    const rel = relationOf(a, aSym!, b, bSym!, dash === '--');
    if (rel) rels.push(rel);
    else warnings.push(`[${a} - ${b}] 다대다 관계는 가져오지 않았습니다.`);
  }
  return build([...entities.values()], rels, warnings);
}

/** 많은 쪽이 자식. 둘 다 하나면 왼쪽이 부모 */
export function relationOf(
  a: string,
  aSym: string,
  b: string,
  bSym: string,
  identifying: boolean,
): RawRelation | null {
  const ea = endOf(aSym);
  const eb = endOf(bSym);
  if (!ea || !eb) return null;
  if (ea.many && eb.many) return null;
  return ea.many
    ? { parent: b, child: a, identifying, cardinality: ea.cardinality }
    : { parent: a, child: b, identifying, cardinality: eb.cardinality };
}
