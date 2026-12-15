import { describe, expect, it } from 'vitest';
import { addColumn, deleteColumn, setColumnPk, updateColumn } from './column.js';
import { createDomain, deleteDomain, findDomainByName, updateDomain } from './domain.js';
import { deleteEntity, updateEntity } from './entity.js';
import { DomainError, type DomainErrorCode } from './errors.js';
import { deleteRelation, updateRelation } from './relation.js';
import { col, newDoc, table } from './test-helpers.js';

function code(fn: () => unknown): DomainErrorCode | undefined {
  try {
    fn();
  } catch (e) {
    if (e instanceof DomainError) return e.code;
    throw e;
  }
  return undefined;
}

describe('오류 코드', () => {
  it('없는 대상은 NOT_FOUND', () => {
    const doc = newDoc();
    const e = table(doc, 't', ['id']);
    expect(code(() => deleteEntity(doc, 'x'))).toBe('NOT_FOUND');
    expect(code(() => updateEntity(doc, 'x', {}))).toBe('NOT_FOUND');
    expect(code(() => deleteColumn(doc, e, 'x'))).toBe('NOT_FOUND');
    expect(code(() => updateRelation(doc, 'x', {}))).toBe('NOT_FOUND');
    expect(code(() => deleteRelation(doc, 'x'))).toBe('NOT_FOUND');
    expect(code(() => deleteDomain(doc, 'x'))).toBe('NOT_FOUND');
    expect(code(() => addColumn(doc, e, { domainId: 'x' }))).toBe('NOT_FOUND');
    expect(code(() => updateColumn(doc, e, col(doc, e, 'id').id, { domainId: 'x' }))).toBe(
      'NOT_FOUND',
    );
  });

  it('도메인 이름 규칙', () => {
    const doc = newDoc();
    const a = createDomain(doc, { name: 'a' });
    createDomain(doc, { name: 'b' });
    expect(code(() => createDomain(doc, { name: ' ' }))).toBe('EMPTY_PNAME');
    expect(code(() => updateDomain(doc, a, { name: 'B' }))).toBe('DUPLICATE_DOMAIN');
    updateDomain(doc, a, { name: 'A2' });
    expect(findDomainByName(doc, ' a2 ')).toBe(a);
    expect(findDomainByName(doc, 'none')).toBeUndefined();
  });

  it('컬럼 물리명 빈 값·PK 지정 no-op', () => {
    const doc = newDoc();
    const e = table(doc, 't', ['id']);
    const id = col(doc, e, 'id').id;
    expect(code(() => updateColumn(doc, e, id, { pName: '' }))).toBe('EMPTY_PNAME');
    expect(code(() => setColumnPk(doc, e, id, true))).toBeUndefined();
  });

  it('컬럼 도메인 변경은 타입·기본값을 도메인 값으로 덮는다', () => {
    const doc = newDoc();
    const d = createDomain(doc, { name: 'd', type: 'INT', default: '0' });
    const e = table(doc, 't', ['id'], ['x']);
    const x = col(doc, e, 'x').id;
    updateColumn(doc, e, x, { domainId: d, type: 'TEXT' });
    expect(col(doc, e, 'x')).toMatchObject({ domainId: d, type: 'INT', default: '0' });
    updateColumn(doc, e, x, { domainId: null, nullable: false, autoIncrement: true, default: '1' });
    expect(col(doc, e, 'x')).toMatchObject({
      domainId: null,
      type: 'INT',
      nullable: false,
      autoIncrement: true,
      default: '1',
    });
  });

  it('도메인 이름만 바꾸면 컬럼은 그대로', () => {
    const doc = newDoc();
    const d = createDomain(doc, { name: 'd', type: 'INT', default: '0' });
    const e = table(doc, 't', ['id']);
    addColumn(doc, e, { pName: 'x', domainId: d });
    updateDomain(doc, d, { name: 'd2', default: '1' });
    expect(col(doc, e, 'x')).toMatchObject({ type: 'INT', default: '1' });
  });
});
