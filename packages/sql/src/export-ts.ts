import type { DiagramData } from '@erdhub/domain';

const IDENT = /^[\p{L}_$][\p{L}\p{N}_$]*$/u;

function pascalCase(s: string): string {
  const name = s
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .map((w) => w[0]!.toUpperCase() + w.slice(1))
    .join('');
  if (!name) return 'Entity';
  return /^\p{N}/u.test(name) ? `Entity${name}` : name;
}

/** SQL 타입 → TS 타입(소문자 포함 검사. 모르는 타입은 any 대신 unknown) */
export function tsType(sqlType: string): string {
  const t = sqlType.toLowerCase();
  if (/int|dec|numeric|float|double|real|number|money|serial/.test(t)) return 'number';
  if (/bool|bit/.test(t)) return 'boolean';
  if (/date|time/.test(t)) return 'Date';
  if (/char|text|clob|blob|binary|uuid|enum|xml/.test(t)) return 'string';
  return 'unknown';
}

/** 엔티티마다 interface 하나. 필드 순서는 엔티티 표시 순서, 주석은 `키 / 코멘트 / SQL 타입` */
export function exportTypeScript(
  data: DiagramData,
  options: { entityIds?: readonly string[] } = {},
): string {
  const selected = options.entityIds ? new Set(options.entityIds) : null;
  const fkColumns = new Set(data.relations.flatMap((r) => r.mappings.map((m) => m.childColumnId)));
  const used = new Set<string>();
  const blocks: string[] = [];
  for (const e of data.entities) {
    if (selected && !selected.has(e.id)) continue;
    const base = pascalCase(e.pName || e.name);
    let name = base;
    for (let n = 2; used.has(name); n++) name = `${base}${n}`;
    used.add(name);

    const lines = e.columns.map((c) => {
      const field = IDENT.test(c.pName) ? c.pName : JSON.stringify(c.pName);
      const nullable = !c.pk && c.nullable;
      const key = [c.pk && 'PK', fkColumns.has(c.id) && 'FK'].filter(Boolean).join(', ');
      const note = [key, c.comment.replace(/\s+/g, ' ').trim(), c.type.trim()]
        .filter(Boolean)
        .join(' / ');
      const type = `${tsType(c.type)}${nullable ? ' | null' : ''}`;
      return `  ${field}: ${type};${note ? ` // ${note}` : ''}`;
    });
    blocks.push(`export interface ${name} {\n${lines.join('\n')}\n}`);
  }
  return blocks.length ? `${blocks.join('\n\n')}\n` : '';
}
