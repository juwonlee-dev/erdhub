import { generateKeyBetween, generateNKeysBetween } from 'fractional-indexing';
import { nanoid } from 'nanoid';
import type * as Y from 'yjs';
import {
  columnsOf,
  entitiesOf,
  getEntity,
  indexesOf,
  mappingsOf,
  newColumnMap,
  readColumn,
  readColumns,
  relationsOf,
  type YEntity,
  type YRelation,
} from './doc.js';
import { nameWithNumbering } from './naming.js';
import type { ColumnData } from './types.js';

/*
 * 트랜잭션·메시지 없이 동작하는 내부 연산. 공개 함수가 transact로 감싸서 호출한다.
 * 불변식:
 *  - relation.mappings[].parentColumnId 는 부모의 PK 컬럼, childColumnId 는 자식의 FK 컬럼
 *  - 식별 관계의 자식 FK 컬럼은 pk=true, 비식별은 pk=false
 *  - 식별 관계 그래프에는 순환이 없다(자기참조는 항상 비식별)
 */

export const newId = () => nanoid();

/** 새 컬럼 n개에 줄 order 키(오름차순) */
export const orderKeys = (n: number): string[] => generateNKeysBetween(null, null, n);

/** a < b 가 아니면(동시 편집으로 같은 키가 생긴 경우 등) 뒤쪽에 붙인다 */
export function keyBetween(a: string | null, b: string | null): string {
  if (a !== null && b !== null && a >= b) return generateKeyBetween(a, null);
  return generateKeyBetween(a, b);
}

/** pk 묶음(또는 일반 묶음)의 맨 뒤 order 키 */
export function orderAtEnd(entity: YEntity, pk: boolean): string {
  const block = readColumns(entity).filter((c) => c.pk === pk);
  return keyBetween(block.at(-1)?.order ?? null, null);
}

/** pk 묶음(또는 일반 묶음)의 맨 앞 order 키 */
export function orderAtStart(entity: YEntity, pk: boolean): string {
  const block = readColumns(entity).filter((c) => c.pk === pk);
  return keyBetween(null, block[0]?.order ?? null);
}

export function columnPNames(entity: YEntity): string[] {
  return readColumns(entity).map((c) => c.pName);
}

export function relationsWhereParent(doc: Y.Doc, entityId: string): YRelation[] {
  return [...relationsOf(doc).values()].filter((r) => r.get('parentId') === entityId);
}

/** 자식 쪽 FK 컬럼이 속한 관계 */
export function relationOfFkColumn(
  doc: Y.Doc,
  entityId: string,
  columnId: string,
): YRelation | undefined {
  return [...relationsOf(doc).values()].find(
    (r) =>
      r.get('childId') === entityId &&
      mappingsOf(r)
        .toArray()
        .some((m) => m.childColumnId === columnId),
  );
}

/** 부모 PK 컬럼을 자식 FK 컬럼으로 복제한 데이터(아직 Y에 넣지 않음) */
export function fkCopy(parentCol: ColumnData, child: YEntity, pk: boolean): ColumnData {
  return {
    ...parentCol,
    id: newId(),
    pName: nameWithNumbering(parentCol.pName, columnPNames(child)),
    pk,
    nullable: pk ? false : parentCol.nullable,
    // FK 컬럼은 부모의 자동 증가를 물려받지 않는다
    autoIncrement: false,
    unique: false,
    order: orderAtEnd(child, pk),
  };
}

/**
 * entity 의 PK 컬럼 columnId 가 새로 생겼을 때, entity 를 부모로 하는 모든 관계의 자식에
 * FK 컬럼을 추가한다. 식별 관계면 추가된 컬럼도 PK라서 손자까지 재귀.
 */
export function propagatePkAdded(doc: Y.Doc, entityId: string, columnId: string): void {
  const parent = getEntity(doc, entityId);
  const parentCol = readColumn(columnsOf(parent).get(columnId)!);
  for (const rel of relationsWhereParent(doc, entityId)) {
    const childId = rel.get('childId') as string;
    const child = getEntity(doc, childId);
    const identifying = rel.get('identifying') as boolean;
    const copy = fkCopy(parentCol, child, identifying);
    columnsOf(child).set(copy.id, newColumnMap(copy));
    mappingsOf(rel).push([{ parentColumnId: columnId, childColumnId: copy.id }]);
    if (identifying) propagatePkAdded(doc, childId, copy.id);
  }
}

/**
 * entity 의 PK 컬럼 columnId 가 PK가 아니게 되었거나 삭제될 때, 이를 참조하는 자식 FK 컬럼을
 * 모두 제거한다(재귀). FK가 하나도 남지 않은 관계는 삭제.
 */
export function removeDescendants(doc: Y.Doc, entityId: string, columnId: string): void {
  for (const rel of relationsWhereParent(doc, entityId)) {
    const mappings = mappingsOf(rel);
    const childId = rel.get('childId') as string;
    for (let i = mappings.length - 1; i >= 0; i--) {
      const m = mappings.get(i);
      if (m.parentColumnId !== columnId) continue;
      mappings.delete(i, 1);
      removeColumnTree(doc, childId, m.childColumnId);
    }
    if (mappings.length === 0) relationsOf(doc).delete(rel.get('id') as string);
  }
}

/** 컬럼과 그 컬럼을 참조하는 후손 FK 컬럼을 모두 삭제 */
export function removeColumnTree(doc: Y.Doc, entityId: string, columnId: string): void {
  const entity = entitiesOf(doc).get(entityId);
  if (!entity || !columnsOf(entity).has(columnId)) return;
  removeDescendants(doc, entityId, columnId);
  columnsOf(entity).delete(columnId);
  // 인덱스에서 빼고, 컬럼이 하나도 남지 않은 인덱스는 삭제
  for (const [id, idx] of [...indexesOf(entity).entries()]) {
    const ids = idx.get('columnIds') as string[];
    if (!ids.includes(columnId)) continue;
    const rest = ids.filter((c) => c !== columnId);
    if (rest.length) idx.set('columnIds', rest);
    else indexesOf(entity).delete(id);
  }
}

/** 관계와 자식 쪽 FK 컬럼(및 그 후손)을 삭제 */
export function deleteRelationInternal(doc: Y.Doc, rel: YRelation): void {
  const childId = rel.get('childId') as string;
  const childColumnIds = mappingsOf(rel)
    .toArray()
    .map((m) => m.childColumnId);
  relationsOf(doc).delete(rel.get('id') as string);
  for (const id of childColumnIds) removeColumnTree(doc, childId, id);
}

/** from 에서 식별 관계를 따라 to 에 도달할 수 있는가 */
export function identifyingPathExists(doc: Y.Doc, from: string, to: string): boolean {
  const seen = new Set<string>();
  const stack = [from];
  while (stack.length) {
    const cur = stack.pop()!;
    if (cur === to) return true;
    if (seen.has(cur)) continue;
    seen.add(cur);
    for (const r of relationsWhereParent(doc, cur)) {
      if (r.get('identifying')) stack.push(r.get('childId') as string);
    }
  }
  return false;
}
