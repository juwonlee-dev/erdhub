import { describe, expect, it } from 'vitest';
import { addColumn } from './column.js';
import { toPlain } from './doc.js';
import { assignDomainByName, createDomain, deleteDomain, updateDomain } from './domain.js';
import { col, newDoc, table } from './test-helpers.js';

describe('도메인', () => {
  it('이름 중복은 거부(대소문자 무시)', () => {
    const doc = newDoc();
    createDomain(doc, { name: 'name50', type: 'VARCHAR(50)' });
    expect(() => createDomain(doc, { name: 'NAME50' })).toThrow(/이미 있습니다/);
  });

  it('도메인 타입을 바꾸면 그 도메인을 쓰는 모든 컬럼에 반영된다', () => {
    const doc = newDoc();
    const d = createDomain(doc, { name: 'name50', type: 'VARCHAR(100)' });
    const a = table(doc, 'a', ['id']);
    const b = table(doc, 'b', ['id']);
    addColumn(doc, a, { pName: 'name', domainId: d });
    addColumn(doc, b, { pName: 'joined_at', domainId: d });
    addColumn(doc, b, { pName: 'other', type: 'INT' });
    updateDomain(doc, d, { type: 'VARCHAR(50)' });
    expect(col(doc, a, 'name').type).toBe('VARCHAR(50)');
    expect(col(doc, b, 'joined_at').type).toBe('VARCHAR(50)');
    expect(col(doc, b, 'other').type).toBe('INT');
  });

  it('도메인을 지우면 연결만 끊기고 타입은 남는다', () => {
    const doc = newDoc();
    const d = createDomain(doc, { name: 'money', type: 'DECIMAL(10,2)' });
    const a = table(doc, 'a', ['id']);
    addColumn(doc, a, { pName: 'price', domainId: d });
    deleteDomain(doc, d);
    expect(col(doc, a, 'price')).toMatchObject({ domainId: null, type: 'DECIMAL(10,2)' });
    expect(toPlain(doc).domains).toHaveLength(0);
  });

  it('셀에 있는 도메인 이름을 입력하면 타입·기본값을 도메인 값으로 채운다', () => {
    const doc = newDoc();
    const d = createDomain(doc, { name: 'name50', type: 'VARCHAR(100)', default: "''" });
    const a = table(doc, 'a', ['id'], ['joined_at']);
    expect(assignDomainByName(doc, a, col(doc, a, 'joined_at').id, 'name50')).toBe(d);
    expect(col(doc, a, 'joined_at')).toMatchObject({
      domainId: d,
      type: 'VARCHAR(100)',
      default: "''",
    });
  });

  it('없는 도메인 이름이면 컬럼의 현재 타입으로 새 도메인을 만든다', () => {
    const doc = newDoc();
    const a = table(doc, 'a', ['id'], ['email']);
    const id = assignDomainByName(doc, a, col(doc, a, 'email').id, 'email_t');
    expect(toPlain(doc).domains).toEqual([
      { id, name: 'email_t', type: 'VARCHAR(100)', default: '' },
    ]);
    expect(col(doc, a, 'email').domainId).toBe(id);
  });

  it('빈 이름이면 연결을 끊는다', () => {
    const doc = newDoc();
    const d = createDomain(doc, { name: 'x', type: 'INT' });
    const a = table(doc, 'a', ['id']);
    const c = addColumn(doc, a, { pName: 'n', domainId: d });
    assignDomainByName(doc, a, c, '  ');
    expect(col(doc, a, 'n')).toMatchObject({ domainId: null, type: 'INT' });
  });
});
