import type * as Y from 'yjs';
import {
  columnsOf,
  getEntity,
  getRelation,
  labelOf,
  mappingsOf,
  newColumnMap,
  newRelationMap,
  readColumns,
  relationsOf,
  type YRelation,
} from './doc.js';
import { DomainError } from './errors.js';
import {
  deleteRelationInternal,
  fkCopy,
  identifyingPathExists,
  newId,
  orderAtEnd,
  propagatePkAdded,
  removeDescendants,
} from './internal.js';
import { transact } from './origin.js';
import type { Cardinality, ColumnMapping } from './types.js';

export interface CreateRelationInput {
  parentId: string;
  childId: string;
  identifying: boolean;
  cardinality: Cardinality;
}

export interface RelationPatch {
  identifying?: boolean;
  cardinality?: Cardinality;
}

function messageOf(doc: Y.Doc, rel: { parentId: string; childId: string }) {
  return {
    parent: labelOf(getEntity(doc, rel.parentId)),
    child: labelOf(getEntity(doc, rel.childId)),
  };
}

function assertNoIdentifyingCycle(doc: Y.Doc, parentId: string, childId: string): void {
  if (identifyingPathExists(doc, childId, parentId)) {
    throw new DomainError(
      'IDENTIFYING_CYCLE',
      '식별 관계가 순환하게 됩니다. 비식별 관계를 사용하세요.',
    );
  }
}

/**
 * 관계 생성. 부모의 PK(식별 FK 포함) 컬럼을 자식에 FK로 복제한다.
 * 같은 물리명이 이미 있으면 숫자를 붙인다. 자기참조는 항상 비식별.
 * 식별 관계면 새 FK가 자식의 PK가 되므로 손자에게도 전파된다.
 */
export function createRelation(doc: Y.Doc, input: CreateRelationInput): string {
  const parent = getEntity(doc, input.parentId);
  const child = getEntity(doc, input.childId);
  const identifying = input.parentId === input.childId ? false : input.identifying;
  const parentPks = readColumns(parent).filter((c) => c.pk);
  if (parentPks.length === 0) {
    throw new DomainError('PARENT_HAS_NO_PK', '부모 엔티티에 PK가 없어 관계를 만들 수 없습니다.');
  }
  if (identifying) assertNoIdentifyingCycle(doc, input.parentId, input.childId);

  const id = newId();
  transact(doc, { action: 'relation.create', ...messageOf(doc, input) }, () => {
    const mappings: ColumnMapping[] = [];
    for (const pc of parentPks) {
      const copy = fkCopy(pc, child, identifying);
      columnsOf(child).set(copy.id, newColumnMap(copy));
      mappings.push({ parentColumnId: pc.id, childColumnId: copy.id });
    }
    relationsOf(doc).set(
      id,
      newRelationMap({
        id,
        parentId: input.parentId,
        childId: input.childId,
        identifying,
        cardinality: input.cardinality,
        mappings,
      }),
    );
    if (identifying) {
      for (const m of mappings) propagatePkAdded(doc, input.childId, m.childColumnId);
    }
  });
  return id;
}

/** 카디널리티 변경, 식별/비식별 전환 */
export function updateRelation(doc: Y.Doc, id: string, patch: RelationPatch): void {
  const rel: YRelation = getRelation(doc, id);
  const parentId = rel.get('parentId') as string;
  const childId = rel.get('childId') as string;
  const wasIdentifying = rel.get('identifying') as boolean;
  const identifying = parentId === childId ? false : (patch.identifying ?? wasIdentifying);
  if (identifying && !wasIdentifying) assertNoIdentifyingCycle(doc, parentId, childId);

  transact(doc, { action: 'relation.update', ...messageOf(doc, { parentId, childId }) }, () => {
    if (patch.cardinality !== undefined) rel.set('cardinality', patch.cardinality);
    if (identifying === wasIdentifying) return;
    rel.set('identifying', identifying);
    const child = getEntity(doc, childId);
    for (const m of mappingsOf(rel).toArray()) {
      const col = columnsOf(child).get(m.childColumnId);
      if (!col) continue;
      if (identifying) {
        col.set('order', orderAtEnd(child, true));
        col.set('pk', true);
        col.set('nullable', false);
        propagatePkAdded(doc, childId, m.childColumnId);
      } else {
        removeDescendants(doc, childId, m.childColumnId);
        col.set('order', orderAtEnd(child, false));
        col.set('pk', false);
      }
    }
  });
}

/** 관계 삭제. 자식의 FK 컬럼과, 그 컬럼을 참조하던 후손 FK도 함께 삭제된다 */
export function deleteRelation(doc: Y.Doc, id: string): void {
  const rel = getRelation(doc, id);
  const ends = { parentId: rel.get('parentId') as string, childId: rel.get('childId') as string };
  transact(doc, { action: 'relation.delete', ...messageOf(doc, ends) }, () =>
    deleteRelationInternal(doc, rel),
  );
}
