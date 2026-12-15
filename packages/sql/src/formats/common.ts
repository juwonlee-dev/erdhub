import {
  newId,
  orderKeys,
  type Cardinality,
  type ColumnData,
  type DiagramData,
  type EntityData,
  type Position,
  type RelationData,
} from '@erdhub/domain';
import { cardinalityOf, type ImportResult } from '../import-ddl.js';

/** 다이어그램 형식에서 읽은 컬럼(이름만 있고 id·순서는 build가 붙인다) */
export interface RawColumn {
  pName: string;
  /** 논리명. 없으면 물리명 */
  name?: string;
  type: string;
  pk: boolean;
  fk?: boolean;
  unique?: boolean;
  nullable?: boolean;
  autoIncrement?: boolean;
  default?: string;
  comment?: string;
}

export interface RawEntity {
  /** 형식 안에서 엔티티를 가리키는 키(노드 id 등) */
  key: string;
  pName: string;
  name?: string;
  comment?: string;
  /** 왼쪽 위 좌표. 없으면 가져올 때 자동 배치 */
  position?: Position | null;
  columns: RawColumn[];
}

export interface RawRelation {
  parent: string;
  child: string;
  identifying?: boolean;
  cardinality?: Cardinality;
  /** 자식 FK 컬럼 물리명(부모 PK 순서). 없으면 이름으로 맞추고, 없으면 만든다 */
  childColumns?: string[];
}

const lower = (s: string) => s.trim().toLowerCase();

/** 읽은 엔티티·관계를 ERD 데이터로 조립한다. 관계의 FK 컬럼은 맞추거나 새로 만든다 */
export function build(
  raws: RawEntity[],
  rels: RawRelation[],
  warnings: string[] = [],
): ImportResult {
  const entities: EntityData[] = [];
  const byKey = new Map<string, EntityData>();
  /** FK 표시가 있던 컬럼 id */
  const fkFlags = new Set<string>();
  const seen = new Set<string>();
  for (const r of raws) {
    const pName = r.pName.trim();
    if (!pName) continue;
    if (seen.has(lower(pName))) {
      warnings.push(`[${pName}] 같은 이름의 엔티티가 두 번 나와 하나만 가져왔습니다.`);
      continue;
    }
    seen.add(lower(pName));
    const cols = [...r.columns.filter((c) => c.pk), ...r.columns.filter((c) => !c.pk)].filter(
      (c, i, all) =>
        c.pName.trim() && all.findIndex((x) => lower(x.pName) === lower(c.pName)) === i,
    );
    const keys = orderKeys(cols.length);
    const e: EntityData = {
      id: newId(),
      name: r.name?.trim() || pName,
      pName,
      comment: r.comment ?? '',
      color: 'default',
      position: r.position
        ? { x: Math.round(r.position.x), y: Math.round(r.position.y) }
        : { x: 0, y: 0 },
      columns: cols.map((c, k) => column(c, keys[k]!)),
      indexes: [],
    };
    e.columns.forEach((c, k) => cols[k]!.fk && fkFlags.add(c.id));
    entities.push(e);
    byKey.set(r.key, e);
  }

  const relations: RelationData[] = [];
  for (const r of rels) {
    const parent = byKey.get(r.parent);
    const child = byKey.get(r.child);
    if (!parent || !child) continue;
    const label = `[${child.pName} → ${parent.pName}]`;
    const pks = parent.columns.filter((c) => c.pk);
    if (!pks.length) {
      warnings.push(`${label} 부모에 PK가 없어 관계를 만들지 않았습니다.`);
      continue;
    }
    const childCols: ColumnData[] = [];
    let ok = true;
    pks.forEach((pk, k) => {
      const wanted = r.childColumns?.[k];
      const found = wanted
        ? child.columns.find((c) => lower(c.pName) === lower(wanted))
        : fkCandidate(parent, child, pk, childCols, fkFlags, r.identifying);
      if (found) return void childCols.push(found);
      if (wanted) {
        ok = false;
        return;
      }
      // 맞는 컬럼이 없으면 FK 컬럼을 만든다(편집기에서 관계를 그을 때와 같은 이름 규칙)
      const taken = new Set(child.columns.map((c) => lower(c.pName)));
      // 부모 PK가 흔한 이름(id)이거나 이미 있으면 "부모_pk"
      const pName =
        taken.has(lower(pk.pName)) || lower(pk.pName) === 'id'
          ? `${parent.pName}_${pk.pName}`
          : pk.pName;
      const made = column(
        { pName, name: pk.name, type: pk.type, pk: !!r.identifying, nullable: !r.identifying },
        '',
      );
      child.columns.push(made);
      childCols.push(made);
    });
    if (!ok) {
      warnings.push(`${label} FK 컬럼을 찾지 못해 관계를 만들지 않았습니다.`);
      continue;
    }
    const identifying = r.identifying ?? (parent !== child && childCols.every((c) => c.pk));
    relations.push({
      id: newId(),
      parentId: parent.id,
      childId: child.id,
      identifying,
      cardinality:
        r.cardinality ??
        cardinalityOf(
          child,
          childCols.map((c) => c.id),
        ),
      mappings: childCols.map((c, k) => ({ parentColumnId: pks[k]!.id, childColumnId: c.id })),
    });
  }
  // 새로 만든 FK 컬럼까지 포함해 순서 키를 다시 매긴다(PK 먼저)
  for (const e of entities) {
    e.columns = [...e.columns.filter((c) => c.pk), ...e.columns.filter((c) => !c.pk)];
    const keys = orderKeys(e.columns.length);
    e.columns.forEach((c, k) => (c.order = keys[k]!));
  }
  const data: DiagramData = { entities, relations, domains: [] };
  return { data, warnings };
}

/**
 * 부모 PK에 대응할 자식 컬럼 고르기. 이름 규칙(부모_pk, 단수형_pk) → 같은 이름 → FK 표시가 있는 컬럼.
 * 자식 자신의 PK는 식별 관계일 수 있을 때만 쓴다
 */
function fkCandidate(
  parent: EntityData,
  child: EntityData,
  pk: ColumnData,
  used: ColumnData[],
  fkFlags: Set<string>,
  identifying: boolean | undefined,
): ColumnData | undefined {
  const free = child.columns.filter((c) => !used.includes(c));
  const base = parent.pName.replace(/(?:es|s)$/i, '');
  const prefixed = [`${parent.pName}_${pk.pName}`, `${base}_${pk.pName}`].map(lower);
  const hit = free.find((c) => prefixed.includes(lower(c.pName)));
  if (hit) return hit;
  // 같은 이름: 자식의 PK면 식별 관계거나 FK 표시가 있을 때만(자기 id를 FK로 잘못 잡지 않게)
  const same = free.find(
    (c) =>
      parent !== child &&
      lower(c.pName) === lower(pk.pName) &&
      (!c.pk || identifying === true || fkFlags.has(c.id)),
  );
  if (same) return same;
  const flagged = free.filter((c) => fkFlags.has(c.id) && lower(c.type) === lower(pk.type));
  return flagged.length === 1 ? flagged[0] : undefined;
}

function column(c: RawColumn, order: string): ColumnData {
  const pName = c.pName.trim();
  return {
    id: newId(),
    name: c.name?.trim() || pName,
    pName,
    domainId: null,
    type: c.type.trim(),
    nullable: c.pk ? false : (c.nullable ?? true),
    default: c.default ?? '',
    comment: c.comment ?? '',
    pk: c.pk,
    unique: !!c.unique,
    autoIncrement: !!c.autoIncrement,
    order,
  };
}

/**
 * 다이어그램 안의 컬럼 한 줄을 읽는다. 여러 도구의 흔한 표기를 받아들인다:
 * "PK id: BIGINT", "+ id : int", "* id : BIGINT <<PK>>", "🔑 id BIGINT NOT NULL", "id int FK"
 */
export function parseColumnLine(line: string): RawColumn | null {
  let s = line.replace(/\s+/g, ' ').trim();
  if (!s || /^[-=_.]{2,}$/.test(s)) return null;
  const col: RawColumn = { pName: '', type: '', pk: false };
  const flag = (re: RegExp, set: () => void) => {
    if (re.test(s)) {
      set();
      s = s
        .replace(re, ' ')
        .replace(/\s+/g, ' ')
        .replace(/^[\s,]+|[\s,]+$/g, '');
    }
  };
  // 메모 형태의 꼬리 설명: "id: int -- 회원 번호", "// 설명"
  const note = /\s(?:--|\/\/|#)\s(.*)$/.exec(s);
  if (note) {
    col.name = note[1]!.trim();
    s = s.slice(0, note.index).trim();
  }
  flag(
    /<<\s*PK\s*>>|\{\s*PK\s*\}|\(PK\)|\bPRIMARY KEY\b|🔑|^PK\b|\bPK$|\bPK,?\s/i,
    () => (col.pk = true),
  );
  flag(/<<\s*FK\s*>>|\{\s*FK\s*\}|\(FK\)|^FK\b|\bFK$|\bFK,?\s/i, () => (col.fk = true));
  flag(
    /<<\s*(?:UK|UQ|unique)\s*>>|\(U[KQ]\)|\bUNIQUE\b|\bU[KQ]$|^U[KQ]\b/i,
    () => (col.unique = true),
  );
  flag(
    /\bAUTO_INCREMENT\b|\bIDENTITY\b|<<\s*(?:AI|generated)\s*>>/i,
    () => (col.autoIncrement = true),
  );
  flag(/\bNOT NULL\b/i, () => (col.nullable = false));
  flag(/\bNULL\b/i, () => (col.nullable = true));
  // 앞 기호: * 필수, + # - ~ 가시성(UML)
  const mark = /^([*+#~-])\s*/.exec(s);
  if (mark) {
    if (mark[1] === '*') col.nullable = false;
    s = s.slice(mark[0].length);
  }
  const colon = s.indexOf(':');
  if (colon > 0) {
    col.pName = s.slice(0, colon).trim();
    col.type = s.slice(colon + 1).trim();
  } else {
    const sp = s.indexOf(' ');
    col.pName = sp === -1 ? s : s.slice(0, sp);
    col.type = sp === -1 ? '' : s.slice(sp + 1).trim();
  }
  col.pName = col.pName.replace(/^["'`[]|["'`\]]$/g, '');
  if (!col.pName) return null;
  return col;
}

/** 표기용 한 줄: "PK id: BIGINT" (parseColumnLine이 그대로 읽는다) */
export function columnLine(c: ColumnData, fk: boolean): string {
  const tags = [c.pk && 'PK', fk && 'FK', c.unique && 'UK'].filter(Boolean).join(',');
  const type = c.type ? `: ${c.type}` : '';
  const nn = !c.pk && !c.nullable ? ' NOT NULL' : '';
  const name = c.name && c.name !== c.pName ? ` -- ${c.name}` : '';
  return `${tags ? `${tags} ` : ''}${c.pName}${type}${nn}${name}`;
}

/** 자식 엔티티별 FK 컬럼 id */
export function fkColumnIds(data: DiagramData): Set<string> {
  return new Set(data.relations.flatMap((r) => r.mappings.map((m) => m.childColumnId)));
}

/** 관계 쪽 표기: 크로우풋(Mermaid·PlantUML 공통). 부모 쪽은 항상 하나 */
const CHILD_END: Record<Cardinality, string> = {
  ZERO_OR_ONE_OR_MANY: 'o{',
  ZERO_OR_MANY: 'o{',
  ZERO_OR_ONE: 'o|',
  ONE_OR_MANY: '|{',
  ONLY_ONE: '||',
  MANY: '|{',
  ONE: '||',
};

export const crowsFoot = (r: RelationData) =>
  `||${r.identifying ? '--' : '..'}${CHILD_END[r.cardinality]}`;

/** 한쪽 끝 기호 → (많음 여부, 카디널리티). 왼쪽 표기("}o")도 뒤집어 읽는다 */
export function endOf(sym: string): { many: boolean; cardinality: Cardinality } | null {
  const s = sym.replace(/[}]/g, '{').split('').sort().join('');
  // 정렬하면 순서 무관: "o{" "{o" → "o{", "|{" "{|" → "{|", "o|" "|o" → "o|", "||"
  const map: Record<string, { many: boolean; cardinality: Cardinality }> = {
    'o{': { many: true, cardinality: 'ZERO_OR_MANY' },
    '{|': { many: true, cardinality: 'ONE_OR_MANY' },
    'o|': { many: false, cardinality: 'ZERO_OR_ONE' },
    '||': { many: false, cardinality: 'ONLY_ONE' },
  };
  return map[s] ?? null;
}

/** 식별자로 쓸 수 없는 글자를 _로(Mermaid·PlantUML·DOT 노드 이름) */
export const identOf = (s: string) => s.replace(/[^\p{L}\p{N}_]/gu, '_') || '_';

/** 위치가 있는 엔티티의 대략 크기(그래프 형식 내보내기용) */
export const ENTITY_W = 240;
export const ROW_H = 26;
export const entityHeight = (e: EntityData) => ROW_H * (e.columns.length + 1) + 8;
