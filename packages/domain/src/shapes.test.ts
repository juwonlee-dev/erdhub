import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import {
  createConnector,
  deleteConnector,
  readConnectors,
  updateConnector,
  CONNECTOR_PRESETS,
} from './connector.js';
import { createEntity, deleteEntity } from './entity.js';
import { DomainError } from './errors.js';
import { copyItems, deleteItems, moveItems, pasteItems } from './items.js';
import { createMemo, readMemos, updateMemo, deleteMemo, memosOf } from './memo.js';
import { DomainOrigin, formatChange } from './origin.js';
import { SHAPES } from './shapes.js';
import { mergeData, parseSnapshot, replaceContent, snapshotFile, snapshotOf } from './snapshot.js';
import { newDoc } from './test-helpers.js';

describe('도형', () => {
  it('카탈로그 기본값으로 만들고 최소 크기·글자 크기·회전을 지킨다', () => {
    const doc = newDoc();
    const id = createMemo(doc, { shape: 'umlClass', position: { x: 0, y: 0 } });
    const s = readMemos(doc)[0]!;
    expect(s).toMatchObject({
      shape: 'umlClass',
      width: SHAPES.umlClass.w,
      height: SHAPES.umlClass.h,
      color: SHAPES.umlClass.fill,
      stroke: SHAPES.umlClass.stroke,
      content: SHAPES.umlClass.text,
    });
    updateMemo(doc, id, { width: 1, height: 1, fontSize: 1000, rotation: -30 });
    expect(readMemos(doc)[0]).toMatchObject({
      width: SHAPES.umlClass.minW,
      height: SHAPES.umlClass.minH,
      fontSize: 200,
      rotation: 330,
    });
  });

  it('shape가 없는 옛 메모는 메모로 읽는다', () => {
    const doc = new Y.Doc();
    const m = new Y.Map<unknown>();
    memosOf(doc).set('old', m);
    m.set('id', 'old');
    m.set('content', new Y.Text('옛 메모'));
    m.set('color', 'blue');
    m.set('position', { x: 1, y: 2 });
    m.set('width', 200);
    m.set('height', 120);
    expect(readMemos(doc)[0]).toMatchObject({ shape: 'memo', content: '옛 메모', fontSize: 14 });
  });

  it('히스토리 문구는 도형 이름', () => {
    expect(formatChange({ action: 'shape.create', shape: '마름모' })).toBe('도형 [마름모] 생성');
    expect(formatChange({ action: 'connector.delete' })).toBe('연결선 삭제');
  });
});

describe('커넥터', () => {
  const setup = () => {
    const doc = newDoc();
    const a = createMemo(doc, { shape: 'rect', position: { x: 0, y: 0 } });
    const b = createMemo(doc, { shape: 'ellipse', position: { x: 400, y: 0 } });
    const e = createEntity(doc, { position: { x: 0, y: 400 } });
    return { doc, a, b, e };
  };

  it('만들기·수정·삭제, 프리셋 값', () => {
    const { doc, a, e } = setup();
    const id = createConnector(doc, { fromId: a, toId: e, ...CONNECTOR_PRESETS.compose });
    expect(readConnectors(doc)[0]).toMatchObject({
      fromId: a,
      toId: e,
      line: 'straight',
      start: 'diamondFilled',
      end: 'none',
      width: 2,
    });
    updateConnector(doc, id, { label: '포함', width: 99, waypoints: [{ x: 1.4, y: 2.6 }] });
    expect(readConnectors(doc)[0]).toMatchObject({
      label: '포함',
      width: 8,
      waypoints: [{ x: 1, y: 3 }],
    });
    deleteConnector(doc, id);
    expect(readConnectors(doc)).toEqual([]);
  });

  it('수정은 허용된 값만 받는다(모르는 선·화살촉은 무시, 굵기·높이 범위)', () => {
    const { doc, a, b } = setup();
    const id = createConnector(doc, { fromId: a, toId: b });
    updateConnector(doc, id, {
      line: 'elbow',
      start: 'diamond',
      end: 'x',
      dashed: true,
      color: '#ff0000',
      width: 0,
      offset: -5.4,
    });
    expect(readConnectors(doc)[0]).toMatchObject({
      line: 'elbow',
      start: 'diamond',
      end: 'x',
      dashed: true,
      color: '#ff0000',
      width: 1,
      offset: 0,
    });
    // @ts-expect-error 잘못된 값
    updateConnector(doc, id, { line: 'zigzag', start: 'bogus', end: 'bogus' });
    expect(readConnectors(doc)[0]).toMatchObject({ line: 'elbow', start: 'diamond', end: 'x' });
    expect(() => updateConnector(doc, 'nope', { dashed: true })).toThrow(DomainError);
    expect(() => deleteConnector(doc, 'nope')).toThrow(DomainError);
  });

  it('스냅샷 파일의 빠지거나 잘못된 값은 기본값으로 채운다', () => {
    const data = parseSnapshot({
      format: 'erdhub-snapshot',
      memos: [
        { id: 'm1', position: { x: 1, y: 2 } },
        { id: 'm2', shape: 'diamond', color: '#123456', stroke: '#000000', rotation: 400 },
        { id: 'm3', shape: 'unknown-shape' },
        { shape: 'rect' },
      ],
      connectors: [
        { id: 'c1', fromId: 'm1', toId: 'm2', line: 'weird', width: 50, waypoints: [{ x: 1 }] },
        { id: 'c2', fromId: 'm1' },
      ],
    });
    expect(data.memos.map((m) => [m.id, m.shape, m.color])).toEqual([
      ['m1', 'memo', 'yellow'],
      ['m2', 'diamond', '#123456'],
      ['m3', 'memo', 'yellow'],
    ]);
    expect(data.memos[1]).toMatchObject({ stroke: '#000000', rotation: 40 });
    expect(data.connectors).toHaveLength(1);
    expect(data.connectors[0]).toMatchObject({
      line: 'straight',
      width: 8,
      waypoints: [{ x: 1, y: 0 }],
      offset: 80,
    });
  });

  it('잘못된 연결은 거부: 없는 항목, 자기 자신, 생명선이 아닌 메시지', () => {
    const { doc, a, b } = setup();
    expect(() => createConnector(doc, { fromId: a, toId: 'nope' })).toThrow(DomainError);
    expect(() => createConnector(doc, { fromId: a, toId: a })).toThrow(DomainError);
    expect(() => createConnector(doc, { fromId: a, toId: b, line: 'message' })).toThrow(
      DomainError,
    );
    const l1 = createMemo(doc, { shape: 'lifeline', position: { x: 0, y: 0 } });
    const l2 = createMemo(doc, { shape: 'lifeline', position: { x: 300, y: 0 } });
    expect(createConnector(doc, { fromId: l1, toId: l2, line: 'message' })).toBeTruthy();
    // 자기 자신에게 보내는 메시지는 된다
    expect(createConnector(doc, { fromId: l1, toId: l1, line: 'message' })).toBeTruthy();
  });

  it('양 끝 항목이 지워지면 커넥터도 지워지고, Undo하면 함께 돌아온다', () => {
    const { doc, a, b, e } = setup();
    createConnector(doc, { fromId: a, toId: b });
    createConnector(doc, { fromId: b, toId: e });
    const undo = new Y.UndoManager(
      [memosOf(doc), doc.getMap('connectors'), doc.getMap('entities'), doc.getMap('relations')],
      { trackedOrigins: new Set([DomainOrigin]), captureTimeout: 0 },
    );
    deleteMemo(doc, a);
    expect(readConnectors(doc)).toHaveLength(1);
    deleteEntity(doc, e);
    expect(readConnectors(doc)).toHaveLength(0);
    undo.undo();
    undo.undo();
    expect(readConnectors(doc)).toHaveLength(2);
    deleteItems(doc, { memoIds: [b] });
    expect(readConnectors(doc)).toHaveLength(0);
  });

  it('양 끝을 같이 옮기면 꺾은 점도 같이 옮겨진다', () => {
    const { doc, a, b } = setup();
    const id = createConnector(doc, { fromId: a, toId: b, waypoints: [{ x: 200, y: 200 }] });
    moveItems(doc, { memos: { [a]: { x: 10, y: 10 }, [b]: { x: 410, y: 10 } } });
    expect(readConnectors(doc).find((c) => c.id === id)!.waypoints).toEqual([{ x: 210, y: 210 }]);
    moveItems(doc, { memos: { [a]: { x: 0, y: 0 } } });
    expect(readConnectors(doc)[0]!.waypoints).toEqual([{ x: 210, y: 210 }]);
  });

  it('복사·붙여넣기는 양 끝이 모두 복사된 커넥터만 새 id로', () => {
    const { doc, a, b, e } = setup();
    createConnector(doc, { fromId: a, toId: b, label: 'ab' });
    createConnector(doc, { fromId: a, toId: e, label: 'ae' });
    const clip = copyItems(doc, { memoIds: [a, b] });
    expect(clip.connectors!.map((c) => c.label)).toEqual(['ab']);
    const out = pasteItems(doc, clip, { x: 50, y: 50 });
    const pasted = readConnectors(doc).filter((c) => out.memoIds.includes(c.fromId));
    expect(pasted).toHaveLength(1);
    expect(out.memoIds).toContain(pasted[0]!.toId);
  });

  it('스냅샷 왕복·가져오기·되돌리기에 도형과 커넥터가 포함된다', () => {
    const { doc, a, b } = setup();
    createConnector(doc, { fromId: a, toId: b, label: 'x' });
    const file = parseSnapshot(JSON.parse(JSON.stringify(snapshotFile(doc, 't'))));
    expect(file.memos.map((m) => m.shape).sort()).toEqual(['ellipse', 'rect']);
    expect(file.connectors).toHaveLength(1);

    const other = newDoc();
    mergeData(other, file);
    const [c] = readConnectors(other);
    const ids = new Set(readMemos(other).map((m) => m.id));
    expect(c?.label).toBe('x');
    expect(ids.has(c!.fromId) && ids.has(c!.toId)).toBe(true);

    const snap = snapshotOf(doc);
    deleteItems(doc, { memoIds: [a, b] });
    replaceContent(doc, snap);
    expect(readConnectors(doc)).toHaveLength(1);
  });
});
