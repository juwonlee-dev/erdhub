import * as Y from 'yjs';
import { assertColumnPName } from './column.js';
import { getColumn, getEntity, labelOf, setText, textOf } from './doc.js';
import { assertEntityPName } from './entity.js';
import { getMemo } from './memo.js';
import { transact } from './origin.js';

/**
 * 입력 중 바로 문서에 쓰는 텍스트 칸(상대 화면에 글자가 실시간으로 보이고, 같은 칸 동시 입력이 병합된다).
 * 물리명 중복 같은 검사는 입력을 마칠 때 checkText로 한다.
 */
export type TextTarget =
  | { kind: 'entity'; entityId: string; field: 'name' | 'pName' | 'comment' }
  | {
      kind: 'column';
      entityId: string;
      columnId: string;
      field: 'name' | 'pName' | 'comment';
    }
  | { kind: 'memo'; memoId: string };

function mapOf(doc: Y.Doc, t: TextTarget): { map: Y.Map<unknown>; key: string } {
  switch (t.kind) {
    case 'entity':
      return { map: getEntity(doc, t.entityId), key: t.field };
    case 'column':
      return { map: getColumn(getEntity(doc, t.entityId), t.columnId), key: t.field };
    case 'memo':
      return { map: getMemo(doc, t.memoId), key: 'content' };
  }
}

export function readText(doc: Y.Doc, t: TextTarget): string {
  const { map, key } = mapOf(doc, t);
  return textOf(map, key);
}

/** 검사 없이 바뀐 글자만 반영 */
export function typeText(doc: Y.Doc, t: TextTarget, value: string): void {
  const { map, key } = mapOf(doc, t);
  if (textOf(map, key) === value) return;
  const message =
    t.kind === 'memo'
      ? ({ action: 'memo.update' } as const)
      : t.kind === 'entity'
        ? ({ action: 'entity.update', entity: labelOf(map) } as const)
        : ({
            action: 'column.update',
            entity: labelOf(getEntity(doc, t.entityId)),
            column: labelOf(map),
          } as const);
  transact(doc, message, () => setText(map, key, value));
}

/** 입력을 마칠 때의 검사. 문제가 있으면 DomainError */
export function checkText(doc: Y.Doc, t: TextTarget, value: string): void {
  if (t.kind === 'entity' && t.field === 'pName') assertEntityPName(doc, value, t.entityId);
  if (t.kind === 'column' && t.field === 'pName') {
    assertColumnPName(getEntity(doc, t.entityId), value, t.columnId);
  }
}

/** 칸의 글자가 바뀔 때마다 알린다(local: 이 클라이언트가 바꿨는지). 구독 해제 함수를 돌려준다 */
export function observeText(
  doc: Y.Doc,
  t: TextTarget,
  fn: (value: string, local: boolean) => void,
): () => void {
  const { map, key } = mapOf(doc, t);
  const y = map.get(key);
  if (!(y instanceof Y.Text)) return () => {};
  const handler = (_e: Y.YTextEvent, tr: Y.Transaction) => fn(y.toString(), tr.local);
  y.observe(handler);
  return () => y.unobserve(handler);
}
