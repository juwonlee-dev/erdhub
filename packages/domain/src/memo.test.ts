import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { DomainError } from './errors.js';
import { createMemo, deleteMemo, MEMO_MIN_SIZE, readMemos, updateMemo } from './memo.js';
import { DEFAULT_META, readMeta, updateMeta } from './meta.js';
import { formatChange } from './origin.js';
import { newDoc } from './test-helpers.js';

describe('memo', () => {
  it('생성·수정·삭제, 크기는 최소 크기 이상으로', () => {
    const doc = newDoc();
    const id = createMemo(doc, { position: { x: 10, y: 20 } });
    expect(readMemos(doc)[0]).toMatchObject({ content: '', color: 'yellow', width: 200 });
    updateMemo(doc, id, {
      content: '할 일',
      color: 'blue',
      width: 10,
      height: 300,
      position: { x: 1, y: 2 },
    });
    expect(readMemos(doc)[0]).toMatchObject({
      id,
      content: '할 일',
      color: 'blue',
      position: { x: 1, y: 2 },
      width: MEMO_MIN_SIZE,
      height: 300,
    });
    deleteMemo(doc, id);
    expect(readMemos(doc)).toEqual([]);
    expect(() => deleteMemo(doc, id)).toThrow(DomainError);
    expect(() => updateMemo(doc, id, {})).toThrow(DomainError);
  });

  it('메시지 문구', () => {
    expect(formatChange({ action: 'memo.create' })).toBe('메모 생성');
    expect(formatChange({ action: 'memo.update' })).toBe('메모 수정');
    expect(formatChange({ action: 'memo.delete' })).toBe('메모 삭제');
    expect(formatChange({ action: 'items.move', count: 3 })).toBe('항목 3개 이동');
    expect(formatChange({ action: 'items.delete', count: 2 })).toBe('항목 2개 삭제');
    expect(formatChange({ action: 'items.paste', count: 1 })).toBe('항목 1개 붙여넣기');
  });
});

describe('meta', () => {
  it('기본값을 채워 읽고, 일부만 바꿀 수 있다. Undo 대상이 아니다', () => {
    const doc = newDoc();
    expect(readMeta(doc)).toEqual(DEFAULT_META);
    const undo = new Y.UndoManager([doc.getMap('meta')]);
    updateMeta(doc, {
      viewMode: 'P',
      display: { comment: true } as never,
      dialect: 'postgresql',
      locked: true,
    });
    expect(readMeta(doc)).toEqual({
      viewMode: 'P',
      display: { ...DEFAULT_META.display, comment: true },
      dialect: 'postgresql',
      locked: true,
    });
    expect(undo.undoStack).toHaveLength(0);
    updateMeta(doc, {});
    expect(readMeta(doc).viewMode).toBe('P');
  });
});
