import { describe, expect, it } from 'vitest';
import { textDiff } from './doc.js';
import { createEntity, updateEntity } from './entity.js';
import { createMemo } from './memo.js';
import { checkText, observeText, readText, typeText } from './text.js';
import { col, newDoc, sync, table } from './test-helpers.js';

describe('textDiff', () => {
  it('공통 앞뒤를 빼고 가운데만 바꾼다', () => {
    expect(textDiff('member', 'members')).toEqual({ index: 6, remove: 0, insert: 's' });
    expect(textDiff('abcdef', 'abXYef')).toEqual({ index: 2, remove: 2, insert: 'XY' });
    expect(textDiff('aaa', 'aa')).toEqual({ index: 2, remove: 1, insert: '' });
    expect(textDiff('', '한글')).toEqual({ index: 0, remove: 0, insert: '한글' });
  });

  it('이모지(서로게이트 쌍)를 쪼개지 않는다', () => {
    const d = textDiff('a😀b', 'a😃b');
    expect(d.insert).toBe('😃');
    expect(d.remove).toBe(2);
  });
});

describe('typeText', () => {
  it('같은 칸에 두 사람이 동시에 입력해도 둘 다 남는다', () => {
    const a = newDoc();
    const e = table(a, 'member', ['id'], ['email']);
    const b = newDoc();
    sync(a, b);
    const c = col(a, e, 'email').id;
    const t = { kind: 'column', entityId: e, columnId: c, field: 'name' } as const;

    typeText(a, t, '로그인');
    typeText(b, t, '이메일');
    sync(a, b);
    // 동기화된 뒤 각자 이어서 입력
    typeText(a, t, readText(a, t) + '용');
    sync(a, b);

    const merged = readText(a, t);
    expect(merged).toBe(readText(b, t));
    expect(merged).toContain('로그인');
    expect(merged).toContain('이메일');
    expect(merged.endsWith('용')).toBe(true);
  });

  it('통째로 바꾸던 update도 바뀐 부분만 반영해 동시 입력을 지우지 않는다', () => {
    const a = newDoc();
    const id = createEntity(a, { pName: 'member', name: '회원', position: { x: 0, y: 0 } });
    const b = newDoc();
    sync(a, b);
    updateEntity(a, id, { name: '회원정보' }); // 뒤에 덧붙임
    updateEntity(b, id, { name: '전체회원' }); // 앞에 덧붙임
    sync(a, b);
    const t = { kind: 'entity', entityId: id, field: 'name' } as const;
    expect(readText(a, t)).toBe('전체회원정보');
  });

  it('검사 없이 쓰고, checkText가 물리명 중복을 알려 준다', () => {
    const d = newDoc();
    createEntity(d, { pName: 'member', position: { x: 0, y: 0 } });
    const id = createEntity(d, { pName: 'orders', position: { x: 0, y: 0 } });
    const t = { kind: 'entity', entityId: id, field: 'pName' } as const;
    typeText(d, t, 'member');
    expect(readText(d, t)).toBe('member');
    expect(() => checkText(d, t, 'member')).toThrow(/이미 있습니다/);
    expect(() => checkText(d, t, '')).toThrow(/비울 수 없습니다/);
    expect(() => checkText(d, { kind: 'entity', entityId: id, field: 'name' }, '')).not.toThrow();

    const e = table(d, 't', ['id'], ['a']);
    const ct = {
      kind: 'column',
      entityId: e,
      columnId: col(d, e, 'a').id,
      field: 'pName',
    } as const;
    expect(() => checkText(d, ct, 'ID')).toThrow(/이미 있습니다/);
  });

  it('메모 내용도 같은 방식으로 쓴다', () => {
    const d = newDoc();
    const m = createMemo(d, { position: { x: 0, y: 0 } });
    typeText(d, { kind: 'memo', memoId: m }, '할 일');
    expect(readText(d, { kind: 'memo', memoId: m })).toBe('할 일');
    typeText(d, { kind: 'memo', memoId: m }, '할 일'); // 같은 값이면 변경 없음
  });
});

describe('observeText', () => {
  it('다른 사람이 바꾼 글자를 알려 준다', () => {
    const a = newDoc();
    const id = createEntity(a, { pName: 'member', name: '회원', position: { x: 0, y: 0 } });
    const b = newDoc();
    sync(a, b);
    const t = { kind: 'entity', entityId: id, field: 'name' } as const;
    const seen: [string, boolean][] = [];
    const off = observeText(a, t, (v, local) => seen.push([v, local]));
    typeText(a, t, '회원정보');
    typeText(b, t, '전체회원');
    sync(a, b);
    off();
    typeText(a, t, 'x');
    expect(seen).toEqual([
      ['회원정보', true],
      ['전체회원정보', false],
    ]);
  });
});
