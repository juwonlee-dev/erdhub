import type * as Y from 'yjs';
import {
  columnsOf,
  getColumn,
  getDomain,
  getEntity,
  labelOf,
  newColumnMap,
  readColumn,
  readColumns,
  readDomain,
  setText,
  type YColumn,
  type YEntity,
} from './doc.js';
import { DomainError } from './errors.js';
import {
  columnPNames,
  deleteRelationInternal,
  keyBetween,
  newId,
  orderAtEnd,
  orderAtStart,
  propagatePkAdded,
  relationOfFkColumn,
  removeColumnTree,
  removeDescendants,
} from './internal.js';
import { nameWithNumbering, samePName } from './naming.js';
import { transact } from './origin.js';

export interface ColumnInput {
  name?: string;
  pName?: string;
  domainId?: string | null;
  type?: string;
  nullable?: boolean;
  default?: string;
  comment?: string;
  pk?: boolean;
  unique?: boolean;
  autoIncrement?: boolean;
}

export type ColumnPatch = Omit<ColumnInput, 'pk'>;

/** 엔티티 안에서 컬럼 물리명이 겹치지 않는지 검사(대소문자 무시) */
export function assertColumnPName(entity: YEntity, pName: string, exceptId?: string): void {
  if (!pName.trim()) throw new DomainError('EMPTY_PNAME', '컬럼 물리명은 비울 수 없습니다.');
  for (const c of readColumns(entity)) {
    if (c.id !== exceptId && samePName(c.pName, pName)) {
      throw new DomainError('DUPLICATE_PNAME', `[${pName}] 물리명이 이미 있습니다.`);
    }
  }
}

function applyDomain(doc: Y.Doc, col: YColumn, domainId: string | null): void {
  col.set('domainId', domainId);
  if (domainId === null) return;
  const d = readDomain(getDomain(doc, domainId));
  setText(col, 'type', d.type);
  setText(col, 'default', d.default);
}

/**
 * 컬럼 추가. 이름을 주지 않으면 PK는 Key, Key2 …, 일반은 Field, Field2 ….
 * 도메인을 주면 타입·기본값은 도메인 값을 따른다. PK면 이 엔티티를 부모로 하는 관계로 FK가 전파된다.
 */
export function addColumn(doc: Y.Doc, entityId: string, input: ColumnInput = {}): string {
  const entity = getEntity(doc, entityId);
  const pk = input.pk ?? false;
  if (pk && input.nullable) {
    throw new DomainError('PK_NOT_NULLABLE', 'PK 컬럼은 NULL을 허용할 수 없습니다.');
  }
  const pName = input.pName ?? nameWithNumbering(pk ? 'Key' : 'Field', columnPNames(entity));
  assertColumnPName(entity, pName);
  if (input.domainId) getDomain(doc, input.domainId);

  const id = newId();
  const name = input.name ?? pName;
  transact(doc, { action: 'column.create', entity: labelOf(entity), column: name || pName }, () => {
    const col = newColumnMap({
      id,
      name,
      pName,
      domainId: null,
      type: input.type ?? '',
      nullable: pk ? false : (input.nullable ?? true),
      default: input.default ?? '',
      comment: input.comment ?? '',
      pk,
      unique: input.unique ?? false,
      autoIncrement: input.autoIncrement ?? false,
      order: orderAtEnd(entity, pk),
    });
    columnsOf(entity).set(id, col);
    if (input.domainId) applyDomain(doc, col, input.domainId);
    if (pk) propagatePkAdded(doc, entityId, id);
  });
  return id;
}

export function updateColumn(
  doc: Y.Doc,
  entityId: string,
  columnId: string,
  patch: ColumnPatch,
): void {
  const entity = getEntity(doc, entityId);
  const col = getColumn(entity, columnId);
  const cur = readColumn(col);
  if (patch.pName !== undefined) assertColumnPName(entity, patch.pName, columnId);
  if (cur.pk && patch.nullable) {
    throw new DomainError('PK_NOT_NULLABLE', 'PK 컬럼은 NULL을 허용할 수 없습니다.');
  }
  if (patch.domainId) getDomain(doc, patch.domainId);

  const message = {
    action: 'column.update' as const,
    entity: labelOf(entity),
    column: patch.name || cur.name || cur.pName,
  };
  transact(doc, message, () => {
    if (patch.name !== undefined) setText(col, 'name', patch.name);
    if (patch.pName !== undefined) setText(col, 'pName', patch.pName);
    if (patch.type !== undefined) setText(col, 'type', patch.type);
    if (patch.default !== undefined) setText(col, 'default', patch.default);
    if (patch.comment !== undefined) setText(col, 'comment', patch.comment);
    if (patch.nullable !== undefined) col.set('nullable', patch.nullable);
    if (patch.unique !== undefined) col.set('unique', patch.unique);
    if (patch.autoIncrement !== undefined) col.set('autoIncrement', patch.autoIncrement);
    // 도메인을 지정하면 타입·기본값은 도메인 값이 우선
    if (patch.domainId !== undefined) applyDomain(doc, col, patch.domainId);
  });
}

/**
 * PK 지정/해제. 지정하면 자식 관계로 FK가 전파되고, 해제하면 자식의 해당 FK가 연쇄 삭제된다.
 * FK 컬럼의 PK 여부는 관계의 식별/비식별로 정해지므로 여기서 바꿀 수 없다(updateRelation 사용).
 */
export function setColumnPk(doc: Y.Doc, entityId: string, columnId: string, pk: boolean): void {
  const entity = getEntity(doc, entityId);
  const col = getColumn(entity, columnId);
  const cur = readColumn(col);
  if (cur.pk === pk) return;
  if (relationOfFkColumn(doc, entityId, columnId)) {
    throw new DomainError(
      'FK_COLUMN_PK',
      'FK 컬럼의 PK 여부는 관계의 식별/비식별 설정으로 바꿉니다.',
    );
  }
  const message = {
    action: pk ? ('column.pk.on' as const) : ('column.pk.off' as const),
    entity: labelOf(entity),
    column: cur.name || cur.pName,
  };
  transact(doc, message, () => {
    if (pk) {
      col.set('order', orderAtEnd(entity, true));
      col.set('pk', true);
      col.set('nullable', false);
      propagatePkAdded(doc, entityId, columnId);
    } else {
      removeDescendants(doc, entityId, columnId);
      col.set('order', orderAtStart(entity, false));
      col.set('pk', false);
    }
  });
}

/**
 * 컬럼 삭제. FK 컬럼이면 그 관계 전체(같은 관계로 생긴 FK 컬럼 모두)를 삭제하고,
 * PK면 자식의 FK도 연쇄 삭제한다.
 */
export function deleteColumn(doc: Y.Doc, entityId: string, columnId: string): void {
  const entity = getEntity(doc, entityId);
  const cur = readColumn(getColumn(entity, columnId));
  const message = {
    action: 'column.delete' as const,
    entity: labelOf(entity),
    column: cur.name || cur.pName,
  };
  transact(doc, message, () => {
    const rel = relationOfFkColumn(doc, entityId, columnId);
    if (rel) deleteRelationInternal(doc, rel);
    else removeColumnTree(doc, entityId, columnId);
  });
}

/**
 * 같은 묶음(PK 묶음 또는 일반 묶음) 안에서 컬럼을 index 위치로 옮긴다.
 * order 값 하나만 바꾸므로 다른 사람이 같은 컬럼을 편집 중이어도 충돌하지 않는다.
 */
export function moveColumn(doc: Y.Doc, entityId: string, columnId: string, index: number): void {
  const entity = getEntity(doc, entityId);
  const col = getColumn(entity, columnId);
  const cur = readColumn(col);
  const block = readColumns(entity).filter((c) => c.pk === cur.pk && c.id !== columnId);
  const i = Math.max(0, Math.min(index, block.length));
  const order = keyBetween(block[i - 1]?.order ?? null, block[i]?.order ?? null);
  transact(
    doc,
    { action: 'column.move', entity: labelOf(entity), column: cur.name || cur.pName },
    () => col.set('order', order),
  );
}
