import type * as Y from 'yjs';
import {
  columnsOf,
  domainsOf,
  entitiesOf,
  newDomainMap,
  newEntityMap,
  newRelationMap,
  relationsOf,
  toPlain,
} from './doc.js';
import { findDomainByName } from './domain.js';
import { DomainError } from './errors.js';
import { newId } from './internal.js';
import {
  connectorDefaults,
  connectorsOf,
  newConnectorMap,
  readConnectors,
  type ConnectorData,
} from './connector.js';
import { memoDefaults, memosOf, newMemoMap, readMemos } from './memo.js';
import { transact } from './origin.js';
import { remapIds } from './remap.js';
import type { DiagramData, EntityData, MemoData, Position } from './types.js';

/** 스냅샷 파일(JSON 다운로드·업로드)과 서버 체크포인트가 쓰는 형태 */
export interface SnapshotData extends DiagramData {
  memos: MemoData[];
  connectors: ConnectorData[];
}

export interface SnapshotFile extends SnapshotData {
  format: 'erdhub-snapshot';
  version: 1;
  name: string;
  createdAt: string;
}

export function snapshotOf(doc: Y.Doc): SnapshotData {
  return { ...toPlain(doc), memos: readMemos(doc), connectors: readConnectors(doc) };
}

export function snapshotFile(doc: Y.Doc, name: string): SnapshotFile {
  return {
    format: 'erdhub-snapshot',
    version: 1,
    name,
    createdAt: new Date().toISOString(),
    ...snapshotOf(doc),
  };
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const str = (v: unknown, fallback = '') => (typeof v === 'string' ? v : fallback);
const bool = (v: unknown, fallback: boolean) => (typeof v === 'boolean' ? v : fallback);
const num = (v: unknown, fallback = 0) =>
  typeof v === 'number' && Number.isFinite(v) ? v : fallback;
const pos = (v: unknown): Position => (isObj(v) ? { x: num(v.x), y: num(v.y) } : { x: 0, y: 0 });
const arr = (v: unknown) => (Array.isArray(v) ? (v as unknown[]).filter(isObj) : []);

/**
 * 업로드한 JSON을 검사해 안전한 값만 꺼낸다(모르는 필드는 버림).
 * 잘못된 파일이면 DomainError('INVALID_SNAPSHOT').
 */
export function parseSnapshot(json: unknown): SnapshotData {
  if (!isObj(json) || json.format !== 'erdhub-snapshot') {
    throw new DomainError('INVALID_SNAPSHOT', 'ERDHub 스냅샷 파일이 아닙니다.');
  }
  const entities: EntityData[] = arr(json.entities)
    .filter((e) => typeof e.id === 'string' && typeof e.pName === 'string' && e.pName.trim())
    .map((e) => ({
      id: e.id as string,
      name: str(e.name),
      pName: e.pName as string,
      comment: str(e.comment),
      color: str(e.color, 'default'),
      position: pos(e.position),
      columns: arr(e.columns)
        .filter((c) => typeof c.id === 'string')
        .map((c) => ({
          id: c.id as string,
          name: str(c.name),
          pName: str(c.pName),
          domainId: typeof c.domainId === 'string' ? c.domainId : null,
          type: str(c.type),
          nullable: bool(c.nullable, true),
          default: str(c.default),
          comment: str(c.comment),
          pk: bool(c.pk, false),
          unique: bool(c.unique, false),
          autoIncrement: bool(c.autoIncrement, false),
          order: str(c.order, 'a0'),
        })),
      indexes: arr(e.indexes)
        .filter((i) => typeof i.id === 'string')
        .map((i) => ({
          id: i.id as string,
          name: str(i.name),
          unique: bool(i.unique, false),
          columnIds: (Array.isArray(i.columnIds) ? i.columnIds : []).filter(
            (x): x is string => typeof x === 'string',
          ),
        })),
    }));
  const relations = arr(json.relations)
    .filter(
      (r) =>
        typeof r.id === 'string' && typeof r.parentId === 'string' && typeof r.childId === 'string',
    )
    .map((r) => ({
      id: r.id as string,
      parentId: r.parentId as string,
      childId: r.childId as string,
      identifying: bool(r.identifying, false),
      cardinality: str(
        r.cardinality,
        'ZERO_OR_ONE_OR_MANY',
      ) as DiagramData['relations'][number]['cardinality'],
      mappings: arr(r.mappings)
        .filter((m) => typeof m.parentColumnId === 'string' && typeof m.childColumnId === 'string')
        .map((m) => ({
          parentColumnId: m.parentColumnId as string,
          childColumnId: m.childColumnId as string,
        })),
    }));
  const domains = arr(json.domains)
    .filter((d) => typeof d.id === 'string')
    .map((d) => ({
      id: d.id as string,
      name: str(d.name),
      type: str(d.type),
      default: str(d.default),
    }));
  const memos = arr(json.memos)
    .filter((m) => typeof m.id === 'string')
    .map((m) => {
      const shape = str(m.shape, 'memo');
      return memoDefaults({
        id: m.id as string,
        shape: shape as MemoData['shape'],
        content: str(m.content),
        ...(typeof m.color === 'string'
          ? { color: m.color }
          : shape === 'memo'
            ? { color: 'yellow' }
            : {}),
        ...(typeof m.stroke === 'string' ? { stroke: m.stroke } : {}),
        textColor: str(m.textColor),
        fontSize: num(m.fontSize, 14),
        rotation: num(m.rotation),
        variant: str(m.variant),
        position: pos(m.position),
        width: num(m.width, 240),
        height: num(m.height, 140),
      });
    });
  const connectors = arr(json.connectors)
    .filter(
      (c) => typeof c.id === 'string' && typeof c.fromId === 'string' && typeof c.toId === 'string',
    )
    .map((c) =>
      connectorDefaults({
        id: c.id as string,
        fromId: c.fromId as string,
        toId: c.toId as string,
        line: str(c.line) as ConnectorData['line'],
        start: str(c.start) as ConnectorData['start'],
        end: str(c.end) as ConnectorData['end'],
        dashed: bool(c.dashed, false),
        color: str(c.color),
        width: num(c.width, 2),
        label: str(c.label),
        waypoints: arr(c.waypoints).map(pos),
        offset: num(c.offset, 80),
      }),
    );
  return { entities, relations, domains, memos, connectors };
}

/** 엔티티 대략 크기(배치용. 실제 크기는 화면이 정한다) */
const ROW_H = 26;
export const estimateSize = (e: EntityData) => ({ w: 260, h: ROW_H * (1 + e.columns.length) + 30 });

export interface MergeResult {
  entityIds: string[];
  memoIds: string[];
  /** 같은 물리명이 이미 있어 건너뛴 엔티티 */
  skipped: string[];
}

/**
 * DDL·스냅샷 가져오기: 현재 문서에 더한다(한 번의 변경 → Ctrl+Z 한 번으로 취소).
 * - 물리명이 이미 있는 엔티티는 건너뛰고, 그 엔티티를 가리키는 관계는 기존 엔티티(같은 물리명 컬럼)에 잇는다
 * - 이름이 같은 도메인은 기존 것을 쓴다
 * - 위치: 모두 (0,0)이면(DDL) 기존 내용 오른쪽에 세로로 쌓고, 아니면 배치를 유지한 채 오른쪽으로 옮긴다
 */
export function mergeData(
  doc: Y.Doc,
  input: DiagramData & { memos?: MemoData[]; connectors?: ConnectorData[] },
): MergeResult {
  const data = remapIds(input);
  // remapIds는 메모를 모르므로 순서대로 대응
  const memos = (input.memos ?? []).map((m) => ({
    ...m,
    id: newId(),
    position: { ...m.position },
  }));
  const out: MergeResult = { entityIds: [], memoIds: [], skipped: [] };
  const existing = new Map<string, EntityData>();
  for (const e of toPlain(doc).entities) existing.set(e.pName.trim().toLowerCase(), e);

  // 새 엔티티와 건너뛴 엔티티의 id·컬럼 대응
  const entityId = new Map<string, string>();
  const columnId = new Map<string, string>();
  const fresh: EntityData[] = [];
  for (const e of data.entities) {
    const same = existing.get(e.pName.trim().toLowerCase());
    if (!same) {
      fresh.push(e);
      continue;
    }
    out.skipped.push(e.pName);
    entityId.set(e.id, same.id);
    for (const c of e.columns) {
      const match = same.columns.find(
        (x) => x.pName.trim().toLowerCase() === c.pName.trim().toLowerCase(),
      );
      if (match) columnId.set(c.id, match.id);
    }
  }
  const count = fresh.length + memos.length;
  if (count === 0 && !data.relations.length) return out;

  // 배치: 기존 내용의 오른쪽
  const placed = toPlain(doc).entities.map((e) => ({ ...e.position, ...estimateSize(e) }));
  for (const m of readMemos(doc)) placed.push({ ...m.position, w: m.width, h: m.height });
  const right = placed.length ? Math.max(...placed.map((p) => p.x + p.w)) + 120 : 100;
  const top = placed.length ? Math.min(...placed.map((p) => p.y)) : 100;
  const all = [...fresh.map((e) => e.position), ...memos.map((m) => m.position)];
  const unplaced = all.every((p) => p.x === 0 && p.y === 0);
  if (unplaced) {
    let x = right;
    let y = top;
    for (const e of fresh) {
      const { h } = estimateSize(e);
      if (y > top && y + h > top + 1600) {
        x += 340;
        y = top;
      }
      e.position = { x, y };
      y += h + 50;
    }
  } else if (all.length) {
    const dx = right - Math.min(...all.map((p) => p.x));
    const dy = top - Math.min(...all.map((p) => p.y));
    for (const p of all) {
      p.x += dx;
      p.y += dy;
    }
  }

  transact(doc, { action: 'diagram.import', count: fresh.length }, () => {
    const domainFor = new Map<string, string>();
    for (const d of data.domains) {
      let id = d.name.trim() ? findDomainByName(doc, d.name) : undefined;
      if (!id) {
        id = d.id;
        domainsOf(doc).set(id, newDomainMap(d));
      }
      domainFor.set(d.id, id);
    }
    for (const e of fresh) {
      const entity = {
        ...e,
        columns: e.columns.map((c) => ({
          ...c,
          domainId: c.domainId ? (domainFor.get(c.domainId) ?? null) : null,
        })),
      };
      entitiesOf(doc).set(entity.id, newEntityMap(entity));
      out.entityIds.push(entity.id);
    }
    const freshIds = new Set(fresh.map((e) => e.id));
    for (const r of data.relations) {
      // 둘 다 기존 엔티티면 이미 있는 관계로 본다
      if (!freshIds.has(r.parentId) && !freshIds.has(r.childId)) continue;
      const parentId = entityId.get(r.parentId) ?? r.parentId;
      const childId = entityId.get(r.childId) ?? r.childId;
      const mappings = r.mappings.map((m) => ({
        parentColumnId: columnId.get(m.parentColumnId) ?? m.parentColumnId,
        childColumnId: columnId.get(m.childColumnId) ?? m.childColumnId,
      }));
      const parent = entitiesOf(doc).get(parentId);
      const child = entitiesOf(doc).get(childId);
      // 기존 엔티티 쪽 컬럼을 물리명으로 찾지 못하면 관계를 버린다
      if (
        !parent ||
        !child ||
        !mappings.every(
          (m) => columnsOf(parent).has(m.parentColumnId) && columnsOf(child).has(m.childColumnId),
        )
      ) {
        continue;
      }
      relationsOf(doc).set(r.id, newRelationMap({ ...r, parentId, childId, mappings }));
    }
    for (const m of memos) {
      memosOf(doc).set(m.id, newMemoMap(m));
      out.memoIds.push(m.id);
    }
    // 커넥터: 양 끝을 새 id로 바꾸고, 끝이 없으면 버린다
    const itemFor = new Map<string, string>();
    input.entities.forEach((e, i) => {
      const id = data.entities[i]!.id;
      itemFor.set(e.id, entityId.get(id) ?? id);
    });
    (input.memos ?? []).forEach((m, i) => itemFor.set(m.id, memos[i]!.id));
    for (const c of input.connectors ?? []) {
      const fromId = itemFor.get(c.fromId);
      const toId = itemFor.get(c.toId);
      if (!fromId || !toId) continue;
      const id = newId();
      connectorsOf(doc).set(id, newConnectorMap({ ...c, id, fromId, toId, waypoints: [] }));
    }
  });
  return out;
}

/** 체크포인트로 되돌리기: 내용 전체를 바꾼다(한 번의 변경 → Ctrl+Z로 취소 가능) */
export function replaceContent(doc: Y.Doc, data: SnapshotData): void {
  transact(doc, { action: 'diagram.restore' }, () => {
    for (const k of [...relationsOf(doc).keys()]) relationsOf(doc).delete(k);
    for (const k of [...entitiesOf(doc).keys()]) entitiesOf(doc).delete(k);
    for (const k of [...domainsOf(doc).keys()]) domainsOf(doc).delete(k);
    for (const k of [...memosOf(doc).keys()]) memosOf(doc).delete(k);
    for (const k of [...connectorsOf(doc).keys()]) connectorsOf(doc).delete(k);
    for (const d of data.domains) domainsOf(doc).set(d.id, newDomainMap(d));
    for (const e of data.entities) entitiesOf(doc).set(e.id, newEntityMap(e));
    for (const r of data.relations) relationsOf(doc).set(r.id, newRelationMap(r));
    for (const m of data.memos) memosOf(doc).set(m.id, newMemoMap(m));
    for (const c of data.connectors ?? []) connectorsOf(doc).set(c.id, newConnectorMap(c));
  });
}

/** 다른 ERD의 도메인 중 이름이 없는 것만 가져온다 */
export function importDomains(doc: Y.Doc, domains: DiagramData['domains']): number {
  const missing = domains.filter((d) => d.name.trim() && !findDomainByName(doc, d.name));
  // 같은 이름이 목록 안에 두 번 있으면 처음 것만
  const seen = new Set<string>();
  const add = missing.filter((d) => {
    const k = d.name.trim().toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  if (!add.length) return 0;
  transact(doc, { action: 'domain.import', count: add.length }, () => {
    for (const d of add) {
      const id = newId();
      domainsOf(doc).set(id, newDomainMap({ ...d, id }));
    }
  });
  return add.length;
}
