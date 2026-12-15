import type { DiagramData } from '@erdhub/domain';
import type { ImportResult } from '../import-ddl.js';
import {
  build,
  columnLine,
  crowsFoot,
  fkColumnIds,
  identOf,
  parseColumnLine,
  type RawEntity,
  type RawRelation,
} from './common.js';
import { relationOf } from './mermaid.js';

/** PlantUML IE 표기(entity 블록, * 필수, <<PK>>·<<FK>>, -- 아래는 일반 컬럼) */
export function exportPlantUml(data: DiagramData): string {
  const fks = fkColumnIds(data);
  const ids = new Map(data.entities.map((e) => [e.id, identOf(e.pName)]));
  const out = ['@startuml', 'hide circle', 'skinparam linetype ortho', ''];
  for (const e of data.entities) {
    const label = e.name && e.name !== e.pName ? e.name : e.pName;
    out.push(`entity "${label.replaceAll('"', "'")}" as ${ids.get(e.id)} {`);
    const pk = e.columns.filter((c) => c.pk);
    const rest = e.columns.filter((c) => !c.pk);
    for (const c of pk) out.push(`  * ${line(c, fks.has(c.id))}`);
    if (pk.length) out.push('  --');
    for (const c of rest) out.push(`  ${c.nullable ? '' : '* '}${line(c, fks.has(c.id))}`);
    out.push('}', '');
  }
  for (const r of data.relations)
    out.push(`${ids.get(r.parentId)} ${crowsFoot(r)} ${ids.get(r.childId)}`);
  out.push('@enduml', '');
  return out.join('\n');
}

/** "id : BIGINT <<PK>> -- 논리명" */
function line(c: DiagramData['entities'][number]['columns'][number], fk: boolean): string {
  const tags = [c.pk && '<<PK>>', fk && '<<FK>>', c.unique && '<<UK>>'].filter(Boolean).join(' ');
  const plain = columnLine({ ...c, pk: false, unique: false, nullable: true }, false);
  const [head, note] = plain.split(' -- ');
  return `${head!.replace(/^(\S+): /, '$1 : ')}${tags ? ` ${tags}` : ''}${note ? ` -- ${note}` : ''}`;
}

export function importPlantUml(text: string): ImportResult {
  const warnings: string[] = [];
  const src = text.replace(/^\s*'.*$/gm, '').replace(/\/'[\s\S]*?'\//g, '');
  const entities = new Map<string, RawEntity>();
  const rels: RawRelation[] = [];
  const lines = src.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.trim();
    // entity "회원" as member {   /  entity member {   /  class member {   /  table(member) {
    const head =
      /^(?:entity|class|table|object)\s+(?:"([^"]+)"\s+as\s+([\p{L}\p{N}_.]+)|([\p{L}\p{N}_.]+)(?:\s+as\s+"([^"]+)")?|"([^"]+)")(?:\s*<<[^>]*>>)?\s*(?:#\S+\s*)?\{\s*$/u.exec(
        line,
      );
    if (head) {
      const key = head[2] ?? head[3] ?? head[5]!;
      const label = head[1] ?? head[4];
      const e: RawEntity = {
        key,
        pName: key,
        ...(label && label !== key ? { name: label } : {}),
        columns: [],
      };
      for (i++; i < lines.length && !/^\s*\}/.test(lines[i]!); i++) {
        const raw = lines[i]!.replace(/\{(?:field|method)\}/g, '').trim();
        if (/^(--|==|\.\.|__)/.test(raw)) continue;
        const c = parseColumnLine(raw);
        if (c) e.columns.push(c);
      }
      if (!entities.has(key)) entities.set(key, e);
      continue;
    }
    const rel =
      /^([\p{L}\p{N}_.]+|"[^"]+")\s+([|}{o]{2})(-+|\.+|-[a-z]+-|\.[a-z]+\.)([|}{o]{2})\s+([\p{L}\p{N}_.]+|"[^"]+")/u.exec(
        line,
      );
    if (!rel) continue;
    const a = rel[1]!.replace(/"/g, '');
    const b = rel[5]!.replace(/"/g, '');
    for (const k of [a, b])
      if (!entities.has(k)) entities.set(k, { key: k, pName: k, columns: [] });
    const r = relationOf(a, rel[2]!, b, rel[4]!, rel[3]![0] === '-');
    if (r) rels.push(r);
    else warnings.push(`[${a} - ${b}] 다대다 관계는 가져오지 않았습니다.`);
  }
  if (!entities.size) throw new Error('entity 블록을 찾지 못했습니다.');
  return build([...entities.values()], rels, warnings);
}
