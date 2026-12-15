import type * as Y from 'yjs';
import {
  columnsOf,
  domainsOf,
  entitiesOf,
  getColumn,
  getDomain,
  getEntity,
  labelOf,
  newDomainMap,
  readColumn,
  readDomain,
  setText,
  textOf,
} from './doc.js';
import { DomainError } from './errors.js';
import { newId } from './internal.js';
import { transact } from './origin.js';

export interface DomainInput {
  name: string;
  type?: string;
  default?: string;
}

export type DomainPatch = Partial<DomainInput>;

export function findDomainByName(doc: Y.Doc, name: string): string | undefined {
  const key = name.trim().toLowerCase();
  for (const d of domainsOf(doc).values()) {
    if (textOf(d, 'name').trim().toLowerCase() === key) return d.get('id') as string;
  }
  return undefined;
}

function assertDomainName(doc: Y.Doc, name: string, exceptId?: string): void {
  if (!name.trim()) throw new DomainError('EMPTY_PNAME', '도메인 이름은 비울 수 없습니다.');
  const found = findDomainByName(doc, name);
  if (found && found !== exceptId) {
    throw new DomainError('DUPLICATE_DOMAIN', `[${name}] 도메인이 이미 있습니다.`);
  }
}

/** 도메인을 쓰는 모든 컬럼 [엔티티 Y.Map, 컬럼 Y.Map] */
function columnsUsing(doc: Y.Doc, domainId: string) {
  const out: Y.Map<unknown>[] = [];
  for (const e of entitiesOf(doc).values()) {
    for (const c of columnsOf(e).values()) if (c.get('domainId') === domainId) out.push(c);
  }
  return out;
}

export function createDomain(doc: Y.Doc, input: DomainInput): string {
  assertDomainName(doc, input.name);
  const id = newId();
  transact(doc, { action: 'domain.create', domain: input.name }, () => {
    domainsOf(doc).set(
      id,
      newDomainMap({ id, name: input.name, type: input.type ?? '', default: input.default ?? '' }),
    );
  });
  return id;
}

/**
 * 도메인 수정. 타입·기본값을 바꾸면 그 도메인을 쓰는 모든 컬럼에 즉시 반영된다.
 */
export function updateDomain(doc: Y.Doc, id: string, patch: DomainPatch): void {
  const d = getDomain(doc, id);
  if (patch.name !== undefined) assertDomainName(doc, patch.name, id);
  transact(doc, { action: 'domain.update', domain: patch.name ?? textOf(d, 'name') }, () => {
    if (patch.name !== undefined) setText(d, 'name', patch.name);
    if (patch.type !== undefined) setText(d, 'type', patch.type);
    if (patch.default !== undefined) setText(d, 'default', patch.default);
    if (patch.type === undefined && patch.default === undefined) return;
    for (const c of columnsUsing(doc, id)) {
      if (patch.type !== undefined) setText(c, 'type', patch.type);
      if (patch.default !== undefined) setText(c, 'default', patch.default);
    }
  });
}

/** 도메인 삭제. 쓰던 컬럼은 도메인 연결만 끊기고 타입·기본값은 그대로 남는다 */
export function deleteDomain(doc: Y.Doc, id: string): void {
  const d = getDomain(doc, id);
  transact(doc, { action: 'domain.delete', domain: textOf(d, 'name') }, () => {
    for (const c of columnsUsing(doc, id)) c.set('domainId', null);
    domainsOf(doc).delete(id);
  });
}

/**
 * 셀에 도메인 이름을 입력했을 때의 동작:
 * 있는 도메인이면 연결하고 타입·기본값을 도메인 값으로, 없으면 컬럼의 현재 타입·기본값으로 새 도메인을 만든다.
 * 빈 이름이면 연결을 끊는다.
 */
export function assignDomainByName(
  doc: Y.Doc,
  entityId: string,
  columnId: string,
  name: string,
): string | null {
  const entity = getEntity(doc, entityId);
  const col = getColumn(entity, columnId);
  const cur = readColumn(col);
  const message = {
    action: 'column.update' as const,
    entity: labelOf(entity),
    column: cur.name || cur.pName,
  };
  if (!name.trim()) {
    transact(doc, message, () => col.set('domainId', null));
    return null;
  }
  let domainId = findDomainByName(doc, name);
  transact(doc, message, () => {
    if (!domainId) {
      domainId = newId();
      domainsOf(doc).set(
        domainId,
        newDomainMap({ id: domainId, name: name.trim(), type: cur.type, default: cur.default }),
      );
    } else {
      const dom = readDomain(getDomain(doc, domainId));
      setText(col, 'type', dom.type);
      setText(col, 'default', dom.default);
    }
    col.set('domainId', domainId);
  });
  return domainId!;
}
