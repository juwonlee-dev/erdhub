import {
  DomainError,
  updateColumn,
  updateDomain,
  type ColumnData,
  type DomainData,
} from '@erdhub/domain';
import type * as Y from 'yjs';
import { useUi } from './ui';

/** 도메인 연산을 실행하고, 규칙 위반(DomainError)은 토스트로 알린다. 실패하면 undefined */
export function run<T>(fn: () => T): T | undefined {
  try {
    return fn();
  } catch (e) {
    if (e instanceof DomainError) {
      useUi.getState().toast(e.message, { tone: 'error' });
      return undefined;
    }
    throw e;
  }
}

/** 성공 여부만 필요할 때(반환값이 없는 연산) */
export function attempt(fn: () => unknown): boolean {
  let ok = true;
  run(() => {
    try {
      fn();
    } catch (e) {
      ok = false;
      throw e;
    }
  });
  return ok;
}

/**
 * 컬럼의 타입·기본값 수정. 연결된 도메인의 값이 비어 있으면 도메인에 채워
 * 같은 도메인을 쓰는 컬럼 모두에 반영한다.
 */
export function setTypeOrDefault(
  doc: Y.Doc,
  entityId: string,
  column: ColumnData,
  field: 'type' | 'default',
  value: string,
  domain: DomainData | undefined,
): boolean {
  if (domain && !domain[field])
    return attempt(() => updateDomain(doc, domain.id, { [field]: value }));
  return attempt(() => updateColumn(doc, entityId, column.id, { [field]: value }));
}
