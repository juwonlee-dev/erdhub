import * as Y from 'yjs';
import { DomainError } from './errors.js';
import type {
  Cardinality,
  ColumnData,
  ColumnMapping,
  DiagramData,
  DomainData,
  EntityData,
  IndexData,
  Position,
  RelationData,
} from './types.js';

/*
 * Y.Doc 구조 (ERD 1개 = Y.Doc 1개)
 *
 * entities  : Y.Map<id, Y.Map>  { id, name: Y.Text, pName: Y.Text, comment: Y.Text,
 *                                 color: string, position: {x,y}, columns: Y.Map<id, Y.Map>,
 *                                 indexes: Y.Map<id, Y.Map{ id, name: Y.Text, unique, columnIds: string[] }> }
 * column    : Y.Map             { id, name/pName/type/default/comment: Y.Text, domainId: string|null,
 *                                 nullable, pk, unique, autoIncrement: boolean, order: string }
 * relations : Y.Map<id, Y.Map>  { id, parentId, childId, identifying, cardinality,
 *                                 mappings: Y.Array<ColumnMapping> }
 * domains   : Y.Map<id, Y.Map>  { id, name/type/default: Y.Text }
 *
 * 텍스트는 Y.Text라서 같은 셀을 동시에 입력해도 글자 단위로 병합된다.
 * 컬럼은 배열이 아니라 order 키로 정렬하므로 이동이 "값 하나 변경"이고 동시 편집과 충돌하지 않는다.
 */

export type YEntity = Y.Map<unknown>;
export type YColumn = Y.Map<unknown>;
export type YRelation = Y.Map<unknown>;
export type YDomain = Y.Map<unknown>;

export const entitiesOf = (doc: Y.Doc) => doc.getMap<YEntity>('entities');
export const relationsOf = (doc: Y.Doc) => doc.getMap<YRelation>('relations');
export const domainsOf = (doc: Y.Doc) => doc.getMap<YDomain>('domains');

export function columnsOf(entity: YEntity): Y.Map<YColumn> {
  return entity.get('columns') as Y.Map<YColumn>;
}

export function indexesOf(entity: YEntity): Y.Map<Y.Map<unknown>> {
  return entity.get('indexes') as Y.Map<Y.Map<unknown>>;
}

export function textOf(m: Y.Map<unknown>, key: string): string {
  const t = m.get(key);
  return t instanceof Y.Text ? t.toString() : '';
}

/**
 * 바뀐 부분만 지우고 넣는다(앞뒤 공통 부분은 그대로). 통째로 바꾸면 다른 사람이 같은 칸에
 * 동시에 입력한 글자가 지워지므로, 최소 변경으로 두 입력이 모두 남게 한다.
 * 내용이 같으면 아무것도 하지 않는다(불필요한 업데이트·히스토리 방지).
 */
export function setText(m: Y.Map<unknown>, key: string, value: string): void {
  const t = m.get(key);
  if (!(t instanceof Y.Text)) {
    m.set(key, new Y.Text(value));
    return;
  }
  const cur = t.toString();
  if (cur === value) return;
  const { index, remove, insert } = textDiff(cur, value);
  if (remove > 0) t.delete(index, remove);
  if (insert) t.insert(index, insert);
}

const isHighSurrogate = (c: number) => c >= 0xd800 && c <= 0xdbff;
const isLowSurrogate = (c: number) => c >= 0xdc00 && c <= 0xdfff;

/** a를 b로 바꾸는 한 구간 치환(공통 앞·뒤를 뺀 가운데). 서로게이트 쌍은 쪼개지 않는다 */
export function textDiff(a: string, b: string): { index: number; remove: number; insert: string } {
  let start = 0;
  const max = Math.min(a.length, b.length);
  while (start < max && a.charCodeAt(start) === b.charCodeAt(start)) start++;
  if (start > 0 && isHighSurrogate(a.charCodeAt(start - 1))) start--;
  let end = 0;
  while (
    end < max - start &&
    a.charCodeAt(a.length - 1 - end) === b.charCodeAt(b.length - 1 - end)
  ) {
    end++;
  }
  if (end > 0 && isLowSurrogate(a.charCodeAt(a.length - end))) end--;
  return { index: start, remove: a.length - start - end, insert: b.slice(start, b.length - end) };
}

export function getEntity(doc: Y.Doc, id: string): YEntity {
  const e = entitiesOf(doc).get(id);
  if (!e) throw new DomainError('NOT_FOUND', `엔티티를 찾을 수 없습니다: ${id}`);
  return e;
}

export function getColumn(entity: YEntity, id: string): YColumn {
  const c = columnsOf(entity).get(id);
  if (!c) throw new DomainError('NOT_FOUND', `컬럼을 찾을 수 없습니다: ${id}`);
  return c;
}

export function getRelation(doc: Y.Doc, id: string): YRelation {
  const r = relationsOf(doc).get(id);
  if (!r) throw new DomainError('NOT_FOUND', `관계를 찾을 수 없습니다: ${id}`);
  return r;
}

export function getDomain(doc: Y.Doc, id: string): YDomain {
  const d = domainsOf(doc).get(id);
  if (!d) throw new DomainError('NOT_FOUND', `도메인을 찾을 수 없습니다: ${id}`);
  return d;
}

/** 히스토리 메시지용 이름: 논리명, 없으면 물리명 */
export function labelOf(m: Y.Map<unknown>): string {
  return textOf(m, 'name') || textOf(m, 'pName');
}

export function mappingsOf(rel: YRelation): Y.Array<ColumnMapping> {
  return rel.get('mappings') as Y.Array<ColumnMapping>;
}

// ---------- 평범한 객체로 읽기 ----------

export function readColumn(c: YColumn): ColumnData {
  return {
    id: c.get('id') as string,
    name: textOf(c, 'name'),
    pName: textOf(c, 'pName'),
    domainId: (c.get('domainId') as string | null) ?? null,
    type: textOf(c, 'type'),
    nullable: c.get('nullable') as boolean,
    default: textOf(c, 'default'),
    comment: textOf(c, 'comment'),
    pk: c.get('pk') as boolean,
    unique: c.get('unique') as boolean,
    autoIncrement: c.get('autoIncrement') as boolean,
    order: c.get('order') as string,
  };
}

/** PK 먼저, 각 묶음 안에서는 order → id 순 */
export function compareColumns(a: ColumnData, b: ColumnData): number {
  if (a.pk !== b.pk) return a.pk ? -1 : 1;
  if (a.order !== b.order) return a.order < b.order ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export function readColumns(entity: YEntity): ColumnData[] {
  return [...columnsOf(entity).values()].map(readColumn).sort(compareColumns);
}

export function readIndex(i: Y.Map<unknown>): IndexData {
  return {
    id: i.get('id') as string,
    name: textOf(i, 'name'),
    unique: i.get('unique') as boolean,
    columnIds: [...(i.get('columnIds') as string[])],
  };
}

export function readEntity(e: YEntity): EntityData {
  return {
    id: e.get('id') as string,
    name: textOf(e, 'name'),
    pName: textOf(e, 'pName'),
    comment: textOf(e, 'comment'),
    color: e.get('color') as string,
    position: { ...(e.get('position') as Position) },
    columns: readColumns(e),
    indexes: [...indexesOf(e).values()].map(readIndex).sort((a, b) => (a.name < b.name ? -1 : 1)),
  };
}

export function readRelation(r: YRelation): RelationData {
  return {
    id: r.get('id') as string,
    parentId: r.get('parentId') as string,
    childId: r.get('childId') as string,
    identifying: r.get('identifying') as boolean,
    cardinality: r.get('cardinality') as Cardinality,
    mappings: mappingsOf(r)
      .toArray()
      .map((m) => ({ ...m })),
  };
}

export function readDomain(d: YDomain): DomainData {
  return {
    id: d.get('id') as string,
    name: textOf(d, 'name'),
    type: textOf(d, 'type'),
    default: textOf(d, 'default'),
  };
}

export function toPlain(doc: Y.Doc): DiagramData {
  return {
    entities: [...entitiesOf(doc).values()].map(readEntity),
    relations: [...relationsOf(doc).values()].map(readRelation),
    domains: [...domainsOf(doc).values()].map(readDomain),
  };
}

// ---------- Y 구조 만들기 ----------

export function newColumnMap(c: ColumnData): YColumn {
  const m = new Y.Map<unknown>();
  m.set('id', c.id);
  m.set('name', new Y.Text(c.name));
  m.set('pName', new Y.Text(c.pName));
  m.set('domainId', c.domainId);
  m.set('type', new Y.Text(c.type));
  m.set('nullable', c.pk ? false : c.nullable);
  m.set('default', new Y.Text(c.default));
  m.set('comment', new Y.Text(c.comment));
  m.set('pk', c.pk);
  m.set('unique', c.unique);
  m.set('autoIncrement', c.autoIncrement);
  m.set('order', c.order);
  return m;
}

export function newEntityMap(e: EntityData): YEntity {
  const m = new Y.Map<unknown>();
  m.set('id', e.id);
  m.set('name', new Y.Text(e.name));
  m.set('pName', new Y.Text(e.pName));
  m.set('comment', new Y.Text(e.comment));
  m.set('color', e.color);
  m.set('position', { ...e.position });
  const cols = new Y.Map<YColumn>();
  for (const c of e.columns) cols.set(c.id, newColumnMap(c));
  m.set('columns', cols);
  const idx = new Y.Map<Y.Map<unknown>>();
  for (const i of e.indexes) idx.set(i.id, newIndexMap(i));
  m.set('indexes', idx);
  return m;
}

export function newIndexMap(i: IndexData): Y.Map<unknown> {
  const m = new Y.Map<unknown>();
  m.set('id', i.id);
  m.set('name', new Y.Text(i.name));
  m.set('unique', i.unique);
  m.set('columnIds', [...i.columnIds]);
  return m;
}

export function newRelationMap(r: RelationData): YRelation {
  const m = new Y.Map<unknown>();
  m.set('id', r.id);
  m.set('parentId', r.parentId);
  m.set('childId', r.childId);
  m.set('identifying', r.identifying);
  m.set('cardinality', r.cardinality);
  const arr = new Y.Array<ColumnMapping>();
  arr.push(r.mappings.map((x) => ({ ...x })));
  m.set('mappings', arr);
  return m;
}

export function newDomainMap(d: DomainData): YDomain {
  const m = new Y.Map<unknown>();
  m.set('id', d.id);
  m.set('name', new Y.Text(d.name));
  m.set('type', new Y.Text(d.type));
  m.set('default', new Y.Text(d.default));
  return m;
}
