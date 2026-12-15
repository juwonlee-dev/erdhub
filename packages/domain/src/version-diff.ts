import type { ConnectorData } from './connector.js';
import type { SnapshotData } from './snapshot.js';
import type { ColumnData, EntityData, MemoData } from './types.js';

export type ChangeKind = 'added' | 'changed' | 'removed';

/** 두 버전 사이에 바뀐 것(위치·크기만 바뀐 것은 변경으로 치지 않는다) */
export interface VersionDiff {
  entities: Record<string, ChangeKind>;
  /** 키: `${entityId}:${columnId}`. 지운 컬럼은 엔티티의 'changed'로만 나타난다 */
  columns: Record<string, 'added' | 'changed'>;
  relations: Record<string, ChangeKind>;
  memos: Record<string, ChangeKind>;
  connectors: Record<string, ChangeKind>;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** 비교에서 뺄 필드(위치·크기·순서처럼 보이는 내용이 아닌 것) */
const omit =
  <T extends object>(...keys: (keyof T)[]) =>
  (x: T) =>
    Object.fromEntries(Object.entries(x).filter(([k]) => !keys.includes(k as keyof T)));
const entityBody = omit<EntityData>('position', 'columns');
const memoBody = omit<MemoData>('position', 'width', 'height');
const connectorBody = omit<ConnectorData>('waypoints');
const columnBody = omit<ColumnData>('order');

function diffList<T extends { id: string }>(
  prev: T[],
  cur: T[],
  body: (x: T) => unknown,
): Record<string, ChangeKind> {
  const out: Record<string, ChangeKind> = {};
  const before = new Map(prev.map((x) => [x.id, x]));
  for (const x of cur) {
    const p = before.get(x.id);
    if (!p) out[x.id] = 'added';
    else if (!same(body(p), body(x))) out[x.id] = 'changed';
    before.delete(x.id);
  }
  for (const id of before.keys()) out[id] = 'removed';
  return out;
}

/** prev가 null이면(첫 버전) 모든 것이 추가된 것 */
export function diffVersions(prev: SnapshotData | null, cur: SnapshotData): VersionDiff {
  const p = prev ?? { entities: [], relations: [], domains: [], memos: [], connectors: [] };
  const columns: VersionDiff['columns'] = {};
  const entities = diffList(p.entities, cur.entities, entityBody);
  const prevEntities = new Map(p.entities.map((e) => [e.id, e]));
  for (const e of cur.entities) {
    const before = prevEntities.get(e.id);
    if (!before) continue;
    const cols = diffList(before.columns, e.columns, columnBody);
    for (const [cid, kind] of Object.entries(cols)) {
      if (kind !== 'removed') columns[`${e.id}:${cid}`] = kind;
    }
    if (
      Object.keys(cols).length ||
      !same(
        before.columns.map((c) => c.id),
        e.columns.map((c) => c.id),
      )
    ) {
      entities[e.id] ??= 'changed';
    }
  }
  return {
    entities,
    columns,
    relations: diffList(p.relations, cur.relations, (r) => r),
    memos: diffList(p.memos, cur.memos, memoBody),
    connectors: diffList(p.connectors ?? [], cur.connectors ?? [], connectorBody),
  };
}

/**
 * 지워진 엔티티·메모(와 그 둘을 잇던 관계)를 cur에 다시 넣는다.
 * 버전 기록 화면에서 지운 것을 흐리게 보여 주기 위한 것(저장하지 않는다).
 */
export function withRemoved(
  cur: SnapshotData,
  prev: SnapshotData | null,
  diff: VersionDiff,
): SnapshotData {
  if (!prev) return cur;
  const entities = [
    ...cur.entities,
    ...prev.entities.filter((e) => diff.entities[e.id] === 'removed'),
  ];
  const ids = new Set(entities.map((e) => e.id));
  return {
    ...cur,
    entities,
    relations: [
      ...cur.relations,
      ...prev.relations.filter(
        (r) => diff.relations[r.id] === 'removed' && ids.has(r.parentId) && ids.has(r.childId),
      ),
    ],
    memos: [...cur.memos, ...prev.memos.filter((m) => diff.memos[m.id] === 'removed')],
  };
}

/** 종류별 개수: 화면의 "엔티티 2개 추가 · 1개 수정" 요약 */
export function countChanges(diff: VersionDiff) {
  const count = (r: Record<string, ChangeKind>) => {
    const c = { added: 0, changed: 0, removed: 0 };
    for (const k of Object.values(r)) c[k]++;
    return c;
  };
  return {
    entities: count(diff.entities),
    relations: count(diff.relations),
    memos: count(diff.memos),
    connectors: count(diff.connectors),
  };
}
