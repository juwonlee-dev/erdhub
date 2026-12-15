import type * as Y from 'yjs';
import { deleteConnectorsOf } from './memo.js';
import {
  entitiesOf,
  getEntity,
  labelOf,
  newEntityMap,
  relationsOf,
  setText,
  textOf,
  type YEntity,
} from './doc.js';
import { DomainError } from './errors.js';
import { deleteRelationInternal, newId, relationsWhereParent } from './internal.js';
import { nameWithNumbering, samePName } from './naming.js';
import { transact } from './origin.js';
import type { Position } from './types.js';

export interface CreateEntityInput {
  position: Position;
  name?: string;
  pName?: string;
  comment?: string;
  color?: string;
}

export interface EntityPatch {
  name?: string;
  pName?: string;
  comment?: string;
  color?: string;
  position?: Position;
}

/** 다이어그램 안에서 물리명이 겹치지 않는지 검사(대소문자 무시) */
export function assertEntityPName(doc: Y.Doc, pName: string, exceptId?: string): void {
  if (!pName.trim()) throw new DomainError('EMPTY_PNAME', '엔티티 물리명은 비울 수 없습니다.');
  for (const e of entitiesOf(doc).values()) {
    if (e.get('id') !== exceptId && samePName(textOf(e, 'pName'), pName)) {
      throw new DomainError('DUPLICATE_PNAME', `[${pName}] 물리명이 이미 있습니다.`);
    }
  }
}

function entityPNames(doc: Y.Doc): string[] {
  return [...entitiesOf(doc).values()].map((e) => textOf(e, 'pName'));
}

/** 이름을 주지 않으면 Untitled, Untitled2 … */
export function createEntity(doc: Y.Doc, input: CreateEntityInput): string {
  const pName = input.pName ?? nameWithNumbering('Untitled', entityPNames(doc));
  assertEntityPName(doc, pName);
  const name = input.name ?? pName;
  const id = newId();
  transact(doc, { action: 'entity.create', entity: name || pName }, () => {
    entitiesOf(doc).set(
      id,
      newEntityMap({
        id,
        name,
        pName,
        comment: input.comment ?? '',
        color: input.color ?? 'default',
        position: { ...input.position },
        columns: [],
        indexes: [],
      }),
    );
  });
  return id;
}

export function updateEntity(doc: Y.Doc, id: string, patch: EntityPatch): void {
  const e = getEntity(doc, id);
  if (patch.pName !== undefined) assertEntityPName(doc, patch.pName, id);
  transact(doc, { action: 'entity.update', entity: patch.name || labelOf(e) }, () => {
    if (patch.name !== undefined) setText(e, 'name', patch.name);
    if (patch.pName !== undefined) setText(e, 'pName', patch.pName);
    if (patch.comment !== undefined) setText(e, 'comment', patch.comment);
    if (patch.color !== undefined) e.set('color', patch.color);
    if (patch.position !== undefined) e.set('position', { ...patch.position });
  });
}

/**
 * 엔티티 삭제. 이 엔티티를 부모로 하는 관계는 자식의 FK 컬럼까지 지우고(연쇄),
 * 이 엔티티가 자식인 관계는 관계만 지운다.
 */
export function deleteEntity(doc: Y.Doc, id: string): void {
  const e: YEntity = getEntity(doc, id);
  transact(doc, { action: 'entity.delete', entity: labelOf(e) }, () =>
    deleteEntityInternal(doc, id),
  );
}

export function deleteEntityInternal(doc: Y.Doc, id: string): void {
  for (const rel of relationsWhereParent(doc, id)) deleteRelationInternal(doc, rel);
  for (const rel of [...relationsOf(doc).values()]) {
    if (rel.get('childId') === id) relationsOf(doc).delete(rel.get('id') as string);
  }
  entitiesOf(doc).delete(id);
  deleteConnectorsOf(doc, [id]);
}
