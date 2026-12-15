import { describe, expect, it } from 'vitest';
import { createConnector, readConnectors } from './connector.js';
import { createEntity } from './entity.js';
import { DomainError } from './errors.js';
import {
  createClassDiagram,
  createFlowchart,
  createSequenceDiagram,
  freeOrigin,
  occupiedBoxes,
  rankAndOrder,
  setSequenceNumbering,
} from './generators.js';
import { logOf } from './log.js';
import { createMemo, readMemos } from './memo.js';
import { DomainOrigin, formatChange } from './origin.js';
import { newDoc } from './test-helpers.js';
import type { MemoData } from './types.js';

const byId = (memos: MemoData[]) => new Map(memos.map((m) => [m.id, m]));
const overlaps = (a: MemoData, b: MemoData) =>
  a.position.x < b.position.x + b.width &&
  b.position.x < a.position.x + a.width &&
  a.position.y < b.position.y + b.height &&
  b.position.y < a.position.y + a.height;

describe('배치 도우미', () => {
  it('빈 캔버스는 100,100, 내용이 있으면 그 오른쪽에서 시작한다', () => {
    const doc = newDoc();
    expect(freeOrigin(doc)).toEqual({ x: 100, y: 100 });
    createEntity(doc, { pName: 'a', position: { x: 40, y: 60 } });
    createMemo(doc, { position: { x: 500, y: 20 }, width: 200, height: 120 });
    expect(occupiedBoxes(doc)).toHaveLength(2);
    expect(freeOrigin(doc)).toEqual({ x: 820, y: 20 });
  });

  it('층은 가장 긴 경로로, 순환은 무시하고, 층 안은 앞 층 위치를 따른다', () => {
    const layers = rankAndOrder(
      ['a', 'b', 'c', 'd', 'e'],
      [
        ['a', 'c'],
        ['b', 'd'],
        ['a', 'd'],
        ['d', 'e'],
        ['c', 'e'],
        ['e', 'a'], // 되돌아가는 간선
        ['a', 'a'],
      ],
    );
    expect(layers[0]).toEqual(['a', 'b']);
    expect(layers[1]!.sort()).toEqual(['c', 'd']);
    expect(layers[2]).toEqual(['e']);
  });
});

describe('시퀀스 다이어그램', () => {
  it('생명선·메시지·활성 구간·노트·구분선·프래그먼트를 한 번에 그린다', () => {
    const doc = newDoc();
    const seen: string[] = [];
    doc.on('afterTransaction', (tr) => {
      if (tr.origin instanceof DomainOrigin) seen.push(formatChange(tr.origin.message));
    });
    const r = createSequenceDiagram(doc, {
      participants: ['Client', { name: 'API', kind: 'control' }, { name: 'DB', kind: 'database' }],
      messages: [
        { from: 'Client', to: 'API', text: 'login' },
        { from: 'API', to: 'DB', text: 'select user' },
        { from: 'DB', to: 'API', text: 'row', reply: true },
        { from: 'API', to: 'API', text: 'check password' },
        { from: 'API', to: 'Client', text: 'token', reply: true },
        { from: 'Client', to: 'API', text: 'log', async: true, color: '#ff0000' },
        { from: 'API', to: 'DB', text: 'lost', failure: true },
      ],
      notes: [
        { text: '인증 시작', over: ['Client', 'API'], afterMessage: -1 },
        { text: '확인', over: ['DB'], afterMessage: 2 },
      ],
      dividers: [{ text: '로그', afterMessage: 4 }, {}],
      fragments: [
        {
          type: 'alt',
          text: '성공',
          fromMessage: 1,
          toMessage: 4,
          elseAt: [{ message: 3, text: '실패' }, { message: 4 }],
        },
        { type: 'loop', fromMessage: 1, toMessage: 2 },
      ],
      activations: [{ participant: 'Client', fromMessage: 0, toMessage: 4 }],
      autoNumber: 3,
      autoActivation: true,
      position: { x: 0, y: 0 },
    });
    expect(seen).toEqual(['시퀀스 다이어그램 만들기(항목 21개)']);
    expect(r.lifelines.map((l) => l.name)).toEqual(['Client', 'API', 'DB']);
    expect(r.messages).toHaveLength(7);
    expect(r.notes).toHaveLength(2);
    expect(r.dividers).toHaveLength(2);
    expect(r.fragments).toHaveLength(4); // 프래그먼트 2 + else 2
    // 지정 1개 + 자동(login→token, select→row) 2개
    expect(r.activations).toHaveLength(3);
    expect(r.autoNumber).toBe(3);
    expect(r.warnings).toEqual([]);

    const memos = byId(readMemos(doc));
    const api = memos.get(r.lifelines[1]!.id)!;
    expect(api).toMatchObject({ shape: 'lifeline', variant: 'control', content: 'API' });
    expect(api.position).toEqual({ x: 200, y: 0 });

    const conns = readConnectors(doc);
    const msg = (i: number) => conns.find((c) => c.id === r.messages[i])!;
    expect(msg(0)).toMatchObject({
      line: 'message',
      end: 'filled',
      dashed: false,
      label: '3. login',
    });
    expect(msg(2)).toMatchObject({ end: 'open', dashed: true, label: '5. row' });
    expect(msg(3).fromId).toBe(msg(3).toId); // 자기 호출
    expect(msg(5)).toMatchObject({ end: 'open', color: '#ff0000' });
    expect(msg(6).end).toBe('x');
    // 메시지는 위에서 아래로
    const ys = r.messages.map((_, i) => msg(i).offset);
    expect([...ys].sort((a, b) => a - b)).toEqual(ys);
    // 요청을 받은 API는 활성 구간 가장자리로 받는다
    expect(memos.get(msg(0).toId)!.shape).toBe('activation');

    // 바깥(alt)이 안쪽(loop)을 감싼다
    const alt = memos.get(r.fragments[0]!)!;
    const loop = memos.get(r.fragments.find((id) => memos.get(id)!.variant === 'loop')!)!;
    expect(alt.position.y).toBeLessThan(loop.position.y);
    expect(alt.position.x).toBeLessThan(loop.position.x);
    expect(alt.position.y + alt.height).toBeGreaterThan(loop.position.y + loop.height);
    expect(alt).toMatchObject({ shape: 'fragment', content: '성공' });
    const elses = [...memos.values()].filter((m) => m.shape === 'else');
    expect(elses.map((e) => e.content).sort()).toEqual(['else', '실패']);
  });

  it('위치를 주지 않으면 기존 내용 오른쪽에 그리고, 지원하지 않는 옵션은 경고한다', () => {
    const doc = newDoc();
    createEntity(doc, { pName: 'a', position: { x: 0, y: 0 } });
    const r = createSequenceDiagram(doc, {
      participants: [
        { name: 'A', kind: 'rparticipant', bottomHeader: true },
        { name: 'B', destroyed: true },
      ],
      messages: [{ from: 'A', to: 'B', delay: 40 }],
      autoNumber: true,
    });
    const a = readMemos(doc).find((m) => m.id === r.lifelines[0]!.id)!;
    expect(a.position.x).toBeGreaterThan(260);
    expect(a.variant).toBe('participant');
    expect(r.autoNumber).toBe(1);
    expect(r.warnings).toHaveLength(3);
    expect(readConnectors(doc)[0]!.label).toBe('1. ');
  });

  it('메시지가 없어도 생명선과 노트를 그린다', () => {
    const doc = newDoc();
    const r = createSequenceDiagram(doc, {
      participants: ['A'],
      notes: [{ over: ['A'] }],
    });
    expect(r.lifelines).toHaveLength(1);
    expect(r.notes).toHaveLength(1);
    expect(r.autoNumber).toBe(false);
  });

  it('잘못된 입력은 아무것도 그리지 않고 거부한다', () => {
    const cases: [Parameters<typeof createSequenceDiagram>[1], RegExp][] = [
      [{ participants: [] }, /1~12명/],
      [{ participants: Array.from({ length: 13 }, (_, i) => `p${i}`) }, /1~12명/],
      [{ participants: [' '] }, /비어/],
      [{ participants: ['A', 'A'] }, /겹칩니다/],
      [{ participants: ['A'], messages: [{ from: 'A', to: 'X' }] }, /없는 이름/],
      [
        {
          participants: ['A'],
          messages: Array.from({ length: 201 }, () => ({ from: 'A', to: 'A' })),
        },
        /200개/,
      ],
      [
        {
          participants: ['A'],
          messages: [{ from: 'A', to: 'A' }],
          fragments: [{ type: 'alt', fromMessage: 0, toMessage: 5 }],
        },
        /범위/,
      ],
      [
        {
          participants: ['A'],
          messages: [
            { from: 'A', to: 'A' },
            { from: 'A', to: 'A' },
          ],
          fragments: [{ type: 'alt', fromMessage: 1, toMessage: 0 }],
        },
        /앞입니다/,
      ],
      [
        {
          participants: ['A'],
          messages: [{ from: 'A', to: 'A' }],
          fragments: [{ type: 'alt', fromMessage: 0, toMessage: 0, elseAt: [{ message: 0 }] }],
        },
        /else 위치/,
      ],
      [
        {
          participants: ['A'],
          messages: [
            { from: 'A', to: 'A' },
            { from: 'A', to: 'A' },
          ],
          activations: [{ participant: 'A', fromMessage: 1, toMessage: 0 }],
        },
        /앞입니다/,
      ],
      [{ participants: ['A'], notes: [{ over: [] }] }, /over/],
      [{ participants: [{ name: 'A', kind: 'robot' }] }, /모양/],
    ];
    for (const [input, message] of cases) {
      const doc = newDoc();
      expect(() => createSequenceDiagram(doc, input)).toThrow(message);
      expect(() => createSequenceDiagram(doc, input)).toThrow(DomainError);
    }
  });

  it('번호 매기기를 켜고 끄면 세로 순서대로 번호가 바뀐다', () => {
    const doc = newDoc();
    expect(setSequenceNumbering(doc, true)).toBe(0);
    const r = createSequenceDiagram(doc, {
      participants: ['A', 'B'],
      messages: [
        { from: 'A', to: 'B', text: 'one' },
        { from: 'B', to: 'A', text: 'two' },
      ],
    });
    // 다른 선(메시지가 아님)은 그대로
    createConnector(doc, { fromId: r.lifelines[0]!.id, toId: r.lifelines[1]!.id, label: 'x' });
    const labels = () =>
      readConnectors(doc)
        .filter((c) => c.line === 'message')
        .sort((a, b) => a.offset - b.offset)
        .map((c) => c.label);
    expect(setSequenceNumbering(doc, 10)).toBe(2);
    expect(labels()).toEqual(['10. one', '11. two']);
    setSequenceNumbering(doc, true);
    expect(labels()).toEqual(['1. one', '2. two']);
    setSequenceNumbering(doc, false);
    expect(labels()).toEqual(['one', 'two']);
    expect(readConnectors(doc).find((c) => c.line !== 'message')!.label).toBe('x');
  });
});

describe('플로우차트', () => {
  it('간선 방향으로 층을 나누고 겹치지 않게 놓는다(TB)', () => {
    const doc = newDoc();
    const r = createFlowchart(doc, {
      nodes: [
        { id: 'start', type: 'start', text: '시작' },
        { id: 'input', type: 'io', text: '입력\n받기' },
        { id: 'ok', type: 'decision', text: '올바른가?' },
        { id: 'save', type: 'database' },
        { id: 'end', type: 'end', text: '끝', color: '#123456' },
        { id: 'c', type: 'connector' },
        { id: 'doc', type: 'document' },
        { id: 'sub', type: 'subprocess' },
        { id: 'prep', type: 'preparation' },
        { id: 'man', type: 'manual' },
        { id: 'p' },
      ],
      edges: [
        { from: 'start', to: 'input' },
        { from: 'input', to: 'ok' },
        { from: 'ok', to: 'save', text: '예' },
        { from: 'ok', to: 'input', text: '아니오', dashed: true, color: '#888' },
        { from: 'save', to: 'end' },
      ],
      origin: { x: 0, y: 0 },
    });
    const memos = byId(readMemos(doc));
    const node = (id: string) => memos.get(r.nodes[id]!)!;
    expect(node('start')).toMatchObject({ shape: 'terminator', content: '시작' });
    expect(node('ok').shape).toBe('decision');
    expect(node('save')).toMatchObject({ shape: 'cylinder', content: 'save' });
    expect(node('end').color).toBe('#123456');
    expect(node('c')).toMatchObject({ shape: 'ellipse', content: '', width: 40 });
    for (const [id, shape] of [
      ['input', 'parallelogram'],
      ['doc', 'document'],
      ['sub', 'subprocess'],
      ['prep', 'hexagon'],
      ['man', 'manualInput'],
      ['p', 'process'],
    ])
      expect(node(id!).shape).toBe(shape);
    // 위에서 아래로
    const order = ['start', 'input', 'ok', 'save', 'end'].map((id) => node(id).position.y);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    const all = [...memos.values()];
    for (const a of all) for (const b of all) if (a !== b) expect(overlaps(a, b)).toBe(false);
    const conns = readConnectors(doc);
    expect(conns).toHaveLength(5);
    expect(conns.find((c) => c.label === '아니오')).toMatchObject({ dashed: true, line: 'elbow' });
  });

  it('LR이면 왼쪽에서 오른쪽으로, 레인은 무시하고 경고한다', () => {
    const doc = newDoc();
    const r = createFlowchart(doc, {
      nodes: [{ id: 'a' }, { id: 'b' }],
      edges: [{ from: 'a', to: 'b' }],
      direction: 'LR',
      lanes: [{ name: 'x', nodes: ['a', 'b'] }],
    });
    const memos = byId(readMemos(doc));
    expect(memos.get(r.nodes.a!)!.position.x).toBeLessThan(memos.get(r.nodes.b!)!.position.x);
    expect(r.lanes).toEqual([]);
    expect(r.warnings[0]).toMatch(/lanes/);
  });

  it('레인(TB)은 열로 나누고 노드를 자기 레인 안에 둔다', () => {
    const doc = newDoc();
    const r = createFlowchart(doc, {
      nodes: [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }],
      edges: [
        { from: 'a', to: 'b' },
        { from: 'b', to: 'c' },
        { from: 'a', to: 'd' },
      ],
      lanes: [{ name: '고객', nodes: ['a', 'c'] }, { nodes: ['b', 'd'] }],
      origin: { x: 0, y: 0 },
    });
    const memos = byId(readMemos(doc));
    const lanes = r.lanes.map((id) => memos.get(id)!);
    expect(lanes.map((l) => l.content)).toEqual(['고객', '']);
    const inside = (n: MemoData, l: MemoData) =>
      n.position.x >= l.position.x &&
      n.position.x + n.width <= l.position.x + l.width &&
      n.position.y >= l.position.y + 30 &&
      n.position.y + n.height <= l.position.y + l.height;
    expect(inside(memos.get(r.nodes.a!)!, lanes[0]!)).toBe(true);
    expect(inside(memos.get(r.nodes.c!)!, lanes[0]!)).toBe(true);
    expect(inside(memos.get(r.nodes.b!)!, lanes[1]!)).toBe(true);
    expect(inside(memos.get(r.nodes.d!)!, lanes[1]!)).toBe(true);
  });

  it('잘못된 입력은 거부한다', () => {
    const cases: [Parameters<typeof createFlowchart>[1], RegExp][] = [
      [{ nodes: [] }, /하나 이상/],
      [{ nodes: [{ id: 'a' }, { id: 'a' }] }, /겹칩니다/],
      [{ nodes: [{ id: 'a' }], edges: [{ from: 'a', to: 'z' }] }, /없는 노드/],
      [{ nodes: [{ id: 'a' }], edges: [{ from: 'a', to: 'a' }] }, /자기 자신/],
      [{ nodes: [{ id: 'a' }], lanes: [{ nodes: ['z'] }] }, /레인에 없는/],
      [{ nodes: [{ id: 'a' }], lanes: [{ nodes: ['a'] }, { nodes: ['a'] }] }, /두 레인/],
      [{ nodes: [{ id: 'a' }, { id: 'b' }], lanes: [{ nodes: ['a'] }] }, /모든 노드/],
    ];
    for (const [input, message] of cases)
      expect(() => createFlowchart(newDoc(), input)).toThrow(message);
  });
});

describe('클래스 다이어그램', () => {
  it('부모를 위에 두고 관계 종류별 화살표로 잇는다', () => {
    const doc = newDoc();
    const seen: string[] = [];
    doc.on('afterTransaction', (tr) => {
      if (tr.origin instanceof DomainOrigin) seen.push(formatChange(tr.origin.message));
    });
    const r = createClassDiagram(doc, {
      classes: [
        { name: 'Dog', attributes: ['- name: String'], methods: ['+ bark(): void'] },
        { name: 'Animal', stereotype: 'abstract', color: '#334455' },
        { name: 'Pet', kind: 'interface', methods: ['+ play(): void'] },
        { name: 'Owner' },
        { name: 'Leg' },
        { name: 'Vet' },
      ],
      relations: [
        { from: 'Dog', to: 'Animal', type: 'inherit' },
        { from: 'Dog', to: 'Pet', type: 'realize' },
        { from: 'Owner', to: 'Dog', type: 'aggregate', label: '1..*' },
        { from: 'Dog', to: 'Leg', type: 'compose' },
        { from: 'Owner', to: 'Vet', type: 'assoc', color: '#f00' },
        { from: 'Vet', to: 'Dog', type: 'depend' },
      ],
    });
    expect(seen).toEqual(['클래스 다이어그램 만들기(항목 12개)']);
    const memos = byId(readMemos(doc));
    const cls = (n: string) => memos.get(r.classes[n]!)!;
    expect(cls('Dog').content).toBe('Dog\n--\n- name: String\n--\n+ bark(): void');
    expect(cls('Animal').content).toBe('«abstract»\nAnimal\n--\n--');
    expect(cls('Animal').color).toBe('#334455');
    expect(cls('Pet')).toMatchObject({ shape: 'umlInterface' });
    expect(cls('Pet').content.startsWith('«interface»\nPet')).toBe(true);
    expect(cls('Animal').position.y).toBeLessThan(cls('Dog').position.y);
    expect(cls('Pet').position.y).toBeLessThan(cls('Dog').position.y);
    const all = [...memos.values()];
    for (const a of all) for (const b of all) if (a !== b) expect(overlaps(a, b)).toBe(false);

    const conns = readConnectors(doc);
    const rel = (i: number) => conns.find((c) => c.id === r.relations[i])!;
    expect(rel(0)).toMatchObject({ end: 'triangle', dashed: false });
    expect(rel(1)).toMatchObject({ end: 'triangle', dashed: true });
    expect(rel(2)).toMatchObject({ start: 'diamond', end: 'none', label: '1..*' });
    expect(rel(3)).toMatchObject({ start: 'diamondFilled', end: 'none' });
    expect(rel(4)).toMatchObject({ end: 'open', color: '#f00' });
    expect(rel(5)).toMatchObject({ end: 'open', dashed: true });
    expect(logOf(doc).length).toBe(0); // 히스토리 기록은 호출한 쪽(웹·서버)이 남긴다
  });

  it('잘못된 입력은 거부한다', () => {
    const cases: [Parameters<typeof createClassDiagram>[1], RegExp][] = [
      [{ classes: [] }, /하나 이상/],
      [{ classes: [{ name: '' }] }, /비어/],
      [{ classes: [{ name: 'A' }, { name: 'A' }] }, /겹칩니다/],
      [
        { classes: [{ name: 'A' }], relations: [{ from: 'A', to: 'B', type: 'assoc' }] },
        /없는 클래스/,
      ],
      [
        { classes: [{ name: 'A' }], relations: [{ from: 'A', to: 'A', type: 'assoc' }] },
        /자기 자신/,
      ],
    ];
    for (const [input, message] of cases)
      expect(() => createClassDiagram(newDoc(), input)).toThrow(message);
  });
});
