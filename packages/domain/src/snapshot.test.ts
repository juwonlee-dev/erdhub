import * as Y from 'yjs';
import { describe, expect, it } from 'vitest';
import { addColumn } from './column.js';
import { toPlain } from './doc.js';
import { createDomain } from './domain.js';
import { DomainError } from './errors.js';
import { appendLog, LOG_LIMIT, readLog } from './log.js';
import { createMemo, readMemos } from './memo.js';
import { DomainOrigin } from './origin.js';
import { createRelation } from './relation.js';
import {
  importDomains,
  mergeData,
  parseSnapshot,
  replaceContent,
  snapshotFile,
  snapshotOf,
} from './snapshot.js';
import { newDoc, table } from './test-helpers.js';
import { validate } from './validate.js';

function sample() {
  const doc = newDoc();
  const d = createDomain(doc, { name: 'name50', type: 'VARCHAR(50)' });
  const member = table(doc, 'member', ['member_id']);
  addColumn(doc, member, { pName: 'name', domainId: d });
  const orders = table(doc, 'orders', ['order_id']);
  createRelation(doc, {
    parentId: member,
    childId: orders,
    identifying: false,
    cardinality: 'MANY',
  });
  createMemo(doc, { position: { x: 10, y: 20 }, content: '메모' });
  return doc;
}

const roundTrip = (doc: Y.Doc) => parseSnapshot(JSON.parse(JSON.stringify(snapshotFile(doc, 'x'))));

describe('스냅샷 파일', () => {
  it('JSON으로 내보냈다가 읽으면 같은 내용', () => {
    const doc = sample();
    expect(roundTrip(doc)).toEqual(snapshotOf(doc));
  });

  it('형식이 다르면 거부한다', () => {
    expect(() => parseSnapshot({ entities: [] })).toThrow(DomainError);
    expect(() => parseSnapshot('x')).toThrow(DomainError);
  });

  it('이상한 값은 버리거나 기본값으로 채운다', () => {
    const s = parseSnapshot({
      format: 'erdhub-snapshot',
      entities: [
        { id: 'e1', pName: 't', position: { x: 'a' }, columns: [{ id: 'c1', nullable: 'x' }] },
        { id: 'e2', pName: '' },
        { pName: 'no-id' },
      ],
      relations: [{ id: 'r', parentId: 'e1' }],
    });
    expect(s.entities).toHaveLength(1);
    expect(s.entities[0]!.position).toEqual({ x: 0, y: 0 });
    expect(s.entities[0]!.columns[0]!.nullable).toBe(true);
    expect(s.relations).toHaveLength(0);
  });
});

describe('가져오기(병합)', () => {
  it('빈 문서에 넣으면 관계·도메인·메모가 유지된다', () => {
    const target = newDoc();
    const r = mergeData(target, roundTrip(sample()));
    const data = toPlain(target);
    expect(r.entityIds).toHaveLength(2);
    expect(data.relations).toHaveLength(1);
    expect(data.domains.map((d) => d.name)).toEqual(['name50']);
    expect(readMemos(target)).toHaveLength(1);
    expect(validate(data)).toEqual([]);
    const name = data.entities
      .find((e) => e.pName === 'member')!
      .columns.find((c) => c.pName === 'name')!;
    expect(name.domainId).toBe(data.domains[0]!.id);
  });

  it('같은 물리명은 건너뛰고, 관계는 기존 엔티티에 잇는다', () => {
    const target = newDoc();
    table(target, 'member', ['member_id']);
    createDomain(target, { name: 'NAME50', type: 'X' });
    const r = mergeData(target, roundTrip(sample()));
    expect(r.skipped).toEqual(['member']);
    const data = toPlain(target);
    expect(data.entities.map((e) => e.pName).sort()).toEqual(['member', 'orders']);
    expect(data.domains).toHaveLength(1);
    const rel = data.relations[0]!;
    expect(data.entities.find((e) => e.id === rel.parentId)!.pName).toBe('member');
    expect(validate(data)).toEqual([]);
  });

  it('DDL처럼 위치가 없으면 기존 내용 오른쪽에 겹치지 않게 쌓는다', () => {
    const target = newDoc();
    table(target, 'existing', ['id']);
    const data = roundTrip(sample());
    for (const e of data.entities) e.position = { x: 0, y: 0 };
    data.memos = [];
    mergeData(target, data);
    const all = toPlain(target).entities;
    const added = all.filter((e) => e.pName !== 'existing');
    for (const e of added) expect(e.position.x).toBeGreaterThan(260);
    expect(added[0]!.position.y).not.toBe(added[1]!.position.y);
  });

  it('한 번의 Undo로 전부 취소된다', () => {
    const target = newDoc();
    const undo = new Y.UndoManager(
      [
        target.getMap('entities'),
        target.getMap('relations'),
        target.getMap('domains'),
        target.getMap('memos'),
      ],
      { trackedOrigins: new Set([DomainOrigin]) },
    );
    mergeData(target, roundTrip(sample()));
    undo.undo();
    expect(toPlain(target).entities).toHaveLength(0);
    expect(readMemos(target)).toHaveLength(0);
  });
});

describe('체크포인트로 되돌리기', () => {
  it('내용 전체를 바꾸고 Undo로 돌아온다', () => {
    const doc = sample();
    const before = snapshotOf(doc);
    table(doc, 'later', ['id']);
    const undo = new Y.UndoManager(
      [doc.getMap('entities'), doc.getMap('relations'), doc.getMap('domains'), doc.getMap('memos')],
      { trackedOrigins: new Set([DomainOrigin]) },
    );
    replaceContent(doc, before);
    expect(snapshotOf(doc)).toEqual(before);
    undo.undo();
    expect(toPlain(doc).entities.map((e) => e.pName)).toContain('later');
  });
});

describe('도메인 가져오기', () => {
  it('없는 이름만 가져온다', () => {
    const doc = newDoc();
    createDomain(doc, { name: 'id', type: 'BIGINT' });
    const n = importDomains(doc, [
      { id: '1', name: 'ID', type: 'INT', default: '' },
      { id: '2', name: 'email', type: 'VARCHAR(255)', default: '' },
      { id: '3', name: 'Email', type: 'TEXT', default: '' },
      { id: '4', name: ' ', type: 'TEXT', default: '' },
    ]);
    expect(n).toBe(1);
    expect(
      toPlain(doc)
        .domains.map((d) => `${d.name}:${d.type}`)
        .sort(),
    ).toEqual(['email:VARCHAR(255)', 'id:BIGINT']);
  });
});

describe('변경 기록', () => {
  it('같은 사람의 같은 변경은 합치고 개수를 제한한다', () => {
    const doc = newDoc();
    appendLog(doc, { message: 'a', user: 'u', at: 0 });
    appendLog(doc, { message: 'a', user: 'u', at: 5000 });
    appendLog(doc, { message: 'a', user: 'v', at: 6000 });
    expect(readLog(doc).map((e) => `${e.user}${e.at}`)).toEqual(['v6000', 'u5000']);
    for (let i = 0; i < LOG_LIMIT + 10; i++) appendLog(doc, { message: `m${i}`, user: 'u', at: i });
    expect(readLog(doc)).toHaveLength(LOG_LIMIT);
    expect(readLog(doc)[0]!.message).toBe(`m${LOG_LIMIT + 9}`);
  });
});
