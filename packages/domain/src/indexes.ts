import type * as Y from 'yjs';
import {
  columnsOf,
  entitiesOf,
  getEntity,
  indexesOf,
  labelOf,
  newIndexMap,
  setText,
  textOf,
  type YEntity,
} from './doc.js';
import { DomainError } from './errors.js';
import { newId } from './internal.js';
import { nameWithNumbering, samePName } from './naming.js';
import { transact } from './origin.js';

export interface IndexInput {
  columnIds: string[];
  name?: string;
  unique?: boolean;
}

export type IndexPatch = Partial<IndexInput>;

function allIndexNames(doc: Y.Doc, exceptId?: string): string[] {
  const names: string[] = [];
  for (const e of entitiesOf(doc).values()) {
    for (const i of indexesOf(e).values()) {
      if (i.get('id') !== exceptId) names.push(textOf(i, 'name'));
    }
  }
  return names;
}

function assertIndexName(doc: Y.Doc, name: string, exceptId?: string): void {
  if (!name.trim()) throw new DomainError('EMPTY_PNAME', '인덱스 이름은 비울 수 없습니다.');
  if (allIndexNames(doc, exceptId).some((n) => samePName(n, name))) {
    throw new DomainError('DUPLICATE_PNAME', `[${name}] 인덱스 이름이 이미 있습니다.`);
  }
}

function assertColumns(entity: YEntity, columnIds: string[]): void {
  if (columnIds.length === 0) {
    throw new DomainError('EMPTY_INDEX', '인덱스에는 컬럼이 하나 이상 있어야 합니다.');
  }
  for (const id of columnIds) {
    if (!columnsOf(entity).has(id)) {
      throw new DomainError('NOT_FOUND', `컬럼을 찾을 수 없습니다: ${id}`);
    }
  }
}

function getIndex(entity: YEntity, id: string): Y.Map<unknown> {
  const i = indexesOf(entity).get(id);
  if (!i) throw new DomainError('NOT_FOUND', `인덱스를 찾을 수 없습니다: ${id}`);
  return i;
}

/** 이름을 주지 않으면 IX_{물리명}, IX_{물리명}2 … */
export function createIndex(doc: Y.Doc, entityId: string, input: IndexInput): string {
  const entity = getEntity(doc, entityId);
  assertColumns(entity, input.columnIds);
  const name = input.name ?? nameWithNumbering(`IX_${textOf(entity, 'pName')}`, allIndexNames(doc));
  assertIndexName(doc, name);
  const id = newId();
  transact(doc, { action: 'index.create', entity: labelOf(entity), index: name }, () => {
    indexesOf(entity).set(
      id,
      newIndexMap({
        id,
        name,
        unique: input.unique ?? false,
        columnIds: [...new Set(input.columnIds)],
      }),
    );
  });
  return id;
}

export function updateIndex(doc: Y.Doc, entityId: string, id: string, patch: IndexPatch): void {
  const entity = getEntity(doc, entityId);
  const idx = getIndex(entity, id);
  if (patch.columnIds !== undefined) assertColumns(entity, patch.columnIds);
  if (patch.name !== undefined) assertIndexName(doc, patch.name, id);
  const message = {
    action: 'index.update' as const,
    entity: labelOf(entity),
    index: patch.name ?? textOf(idx, 'name'),
  };
  transact(doc, message, () => {
    if (patch.name !== undefined) setText(idx, 'name', patch.name);
    if (patch.unique !== undefined) idx.set('unique', patch.unique);
    if (patch.columnIds !== undefined) idx.set('columnIds', [...new Set(patch.columnIds)]);
  });
}

export function deleteIndex(doc: Y.Doc, entityId: string, id: string): void {
  const entity = getEntity(doc, entityId);
  const idx = getIndex(entity, id);
  const message = {
    action: 'index.delete' as const,
    entity: labelOf(entity),
    index: textOf(idx, 'name'),
  };
  transact(doc, message, () => indexesOf(entity).delete(id));
}
