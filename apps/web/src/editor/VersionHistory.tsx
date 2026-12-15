import {
  countChanges,
  diffVersions,
  readLog,
  replaceContent,
  snapshotOf,
  withRemoved,
  type SnapshotData,
  type VersionDiff,
} from '@erdhub/domain';
import { useReactFlow } from '@xyflow/react';
import { ArrowLeft, Pencil, RotateCcw } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import * as Y from 'yjs';
import { useAuth } from '../auth-context';
import {
  createSnapshot,
  listVersions,
  renameSnapshot,
  saveVersion,
  snapshotState,
  type Person,
  type Version,
} from '../diagrams';
import { Canvas } from './Canvas';
import { SessionContext, useSession } from './context';
import { DiagramContext, useDiagram, useReadOnly } from './diagram-context';
import { colorFor } from './presence';
import { DiagramSession } from './session';
import { useUi } from './ui';

const CURRENT = 'current';

const dayKey = (d: Date) => d.toDateString();
function dayLabel(d: Date) {
  const today = new Date();
  const yesterday = new Date(Date.now() - 86_400_000);
  if (dayKey(d) === dayKey(today)) return '오늘';
  if (dayKey(d) === dayKey(yesterday)) return '어제';
  return d.toLocaleDateString('ko', {
    year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric',
    month: 'long',
    day: 'numeric',
  });
}
const timeLabel = (iso: string) =>
  new Date(iso).toLocaleString('ko', {
    month: 'long',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

interface Shown {
  id: string;
  /** 비교한 직전 버전이 없으면 null(첫 버전) */
  diff: VersionDiff;
  data: SnapshotData;
}

/**
 * 버전 기록: 오른쪽에 시간순 버전 목록, 왼쪽에 고른 버전을 읽기 전용으로.
 * 직전 버전과 비교해 추가·수정·삭제된 곳을 색으로 보여 주고, 그 버전으로 되돌릴 수 있다.
 */
export function VersionHistory() {
  const live = useSession();
  const state = useDiagram()!;
  const diagram = state.diagram;
  const { billing } = useAuth();
  const canRestore = useReadOnly() === null;
  const set = useUi((s) => s.set);
  const toast = useUi((s) => s.toast);

  const [list, setList] = useState<{
    versions: Version[];
    current: { editors: Person[] } | null;
    days: number | null;
  }>();
  const [error, setError] = useState('');
  const [picked, setSelected] = useState(CURRENT);
  const [shown, setShown] = useState<Shown | null>(null);
  const [showChanges, setShowChanges] = useState(true);
  const [namedOnly, setNamedOnly] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const cache = useRef(new Map<string, SnapshotData>());
  const fitted = useRef(false);
  const rf = useReactFlow();
  // 미리보기 문서 하나를 두고 버전을 바꿀 때마다 내용만 갈아 끼운다(화면 위치 유지)
  const [preview, setPreview] = useState<DiagramSession | null>(null);
  useEffect(() => {
    let alive = true;
    const s = new DiagramSession({ data: snapshotOf(live.doc) });
    void s.ready.then(() => alive && setPreview(s));
    return () => {
      alive = false;
      setPreview(null);
      s.destroy();
    };
  }, [live]);
  useEffect(() => () => set({ versionMarks: null }), [set]);

  // 마지막 버전 이후 바뀐 것이 없으면 맨 위 버전이 곧 현재 상태
  const selected =
    picked === CURRENT && list && !list.current && list.versions[0] ? list.versions[0].id : picked;

  const reload = () =>
    listVersions(diagram.id)
      .then(setList)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  useEffect(() => {
    void reload();
    // 처음 한 번
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [diagram.id]);

  // 고른 버전과 그 직전 버전을 불러와 비교
  useEffect(() => {
    if (!list) return;
    let alive = true;
    const dataOf = async (id: string): Promise<SnapshotData> => {
      if (id === CURRENT) return snapshotOf(live.doc);
      const hit = cache.current.get(id);
      if (hit) return hit;
      const doc = new Y.Doc();
      Y.applyUpdate(doc, await snapshotState(diagram.id, id));
      const data = snapshotOf(doc);
      doc.destroy();
      cache.current.set(id, data);
      return data;
    };
    const ids = [CURRENT, ...list.versions.map((v) => v.id)];
    const prevId = ids[ids.indexOf(selected) + 1];
    Promise.all([dataOf(selected), prevId ? dataOf(prevId) : null])
      .then(([data, prev]) => {
        if (!alive) return;
        const diff = diffVersions(prev, data);
        setShown({ id: selected, diff, data: withRemoved(data, prev, diff) });
      })
      .catch(
        (e: unknown) =>
          alive && toast(e instanceof Error ? e.message : String(e), { tone: 'error' }),
      );
    return () => {
      alive = false;
    };
  }, [list, selected, live, diagram.id, toast]);

  // 미리보기에 반영(변경사항 표시를 끄면 지운 것은 빼고 색도 없앤다)
  useEffect(() => {
    if (!shown || !preview) return;
    const ghosts = new Set(
      Object.entries({ ...shown.diff.entities, ...shown.diff.memos })
        .filter(([, k]) => k === 'removed')
        .map(([id]) => id),
    );
    replaceContent(
      preview.doc,
      showChanges
        ? shown.data
        : {
            ...shown.data,
            entities: shown.data.entities.filter((e) => !ghosts.has(e.id)),
            memos: shown.data.memos.filter((m) => !ghosts.has(m.id)),
            relations: shown.data.relations.filter((r) => shown.diff.relations[r.id] !== 'removed'),
          },
    );
    set({ versionMarks: showChanges ? shown.diff : null });
    // 처음 한 번은 지운 것까지 보이게 화면에 맞춘다(그 뒤로는 보던 위치 유지)
    if (!fitted.current) {
      fitted.current = true;
      requestAnimationFrame(() => void rf.fitView({ padding: '7%', maxZoom: 1 }));
    }
  }, [shown, showChanges, preview, set, rf]);

  const close = () => set({ versions: false, versionMarks: null });

  const versionOf = (id: string) => list?.versions.find((v) => v.id === id);
  const labelOf = (id: string) => {
    if (id === CURRENT) return '현재 버전';
    const v = versionOf(id);
    return v ? v.name || timeLabel(v.createdAt) : '';
  };

  const restore = async () => {
    const v = versionOf(selected);
    const data = cache.current.get(selected);
    if (!v || !data) return;
    setBusy(true);
    try {
      // 아직 버전으로 남지 않은 지금 상태를 먼저 남겨 둔다
      await saveVersion(diagram.id);
      replaceContent(live.doc, data);
      close();
      toast(`${labelOf(selected)} 버전으로 복원했습니다.`, {
        action: { label: '실행 취소', run: () => live.undo.undo() },
      });
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), { tone: 'error' });
      setBusy(false);
    }
  };

  const rename = async (id: string, name: string) => {
    setRenaming(null);
    try {
      if (id === CURRENT) {
        if (!name) return;
        // 현재 상태에 이름 붙이기 = 이름 있는 스냅샷
        await createSnapshot(diagram.id, name);
        await reload();
        setSelected(CURRENT);
        return;
      }
      await renameSnapshot(diagram.id, id, name);
      setList(
        (l) => l && { ...l, versions: l.versions.map((v) => (v.id === id ? { ...v, name } : v)) },
      );
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), { tone: 'error' });
    }
  };

  // 시간 구간 안의 변경 기록(문서에 함께 저장된 기록)
  const logFor = (id: string) => {
    if (!list) return [];
    const ids = [CURRENT, ...list.versions.map((v) => v.id)];
    const at = (x: string | undefined) =>
      x === undefined ? 0 : x === CURRENT ? Infinity : new Date(versionOf(x)!.createdAt).getTime();
    const to = at(id);
    const from = at(ids[ids.indexOf(id) + 1]);
    return readLog(live.doc).filter((e) => e.at > from && e.at <= to);
  };

  const items = list
    ? [
        ...(list.current ? [{ id: CURRENT, editors: list.current.editors } as const] : []),
        ...list.versions.filter((v) => !namedOnly || v.name),
      ]
    : [];
  let lastDay = '';
  const summary = shown && shown.id === selected ? countChanges(shown.diff) : null;
  const log = logFor(selected);

  return (
    <div className="editor versions with-inspector">
      <header className="editor-top version-top">
        <button
          type="button"
          className="icon-btn"
          aria-label="버전 기록 닫기"
          title="편집으로 돌아가기"
          onClick={close}
        >
          <ArrowLeft size={18} />
        </button>
        <div className="version-title">
          <strong>{labelOf(selected)}</strong>
          <span className="muted">{diagram.name}</span>
        </div>
        {canRestore &&
          selected !== CURRENT &&
          !(selected === list?.versions[0]?.id && !list.current) && (
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy || !shown}
              onClick={() => void restore()}
            >
              <RotateCcw size={15} /> 이 버전 복원
            </button>
          )}
      </header>
      <div className="editor-body">
        {preview ? (
          <SessionContext value={preview}>
            <DiagramContext
              value={{ diagram: { ...diagram, role: 'VIEWER' }, setDiagram: () => {} }}
            >
              <Canvas />
            </DiagramContext>
          </SessionContext>
        ) : (
          <div className="canvas" />
        )}
        <aside className="inspector side-panel wide version-panel" aria-label="버전 기록">
          <div className="insp-head">
            <h2>버전 기록</h2>
          </div>
          <div className="version-filters">
            <label className="check">
              <input
                type="checkbox"
                checked={showChanges}
                onChange={(e) => setShowChanges(e.target.checked)}
              />
              변경사항 표시
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={namedOnly}
                onChange={(e) => setNamedOnly(e.target.checked)}
              />
              이름 지정된 버전만
            </label>
          </div>
          {showChanges && summary && (
            <div className="version-summary" aria-label="이 버전의 변경사항">
              <ChangeLegend />
              <ChangeLine label="엔티티" c={summary.entities} />
              <ChangeLine label="관계" c={summary.relations} />
              <ChangeLine label="메모·도형" c={summary.memos} />
              <ChangeLine label="연결선" c={summary.connectors} />
              {Object.values(summary).every((c) => c.added + c.changed + c.removed === 0) && (
                <p className="hint">눈에 보이는 내용은 바뀌지 않았습니다(위치·크기 이동 등).</p>
              )}
              {log.length > 0 && (
                <details>
                  <summary>변경 내용 {log.length}건</summary>
                  <ul className="version-log">
                    {log.slice(0, 100).map((e, i) => (
                      <li key={`${e.at}-${i}`}>
                        <span>{e.message}</span>
                        <span className="muted">
                          {e.user} ·{' '}
                          {new Date(e.at).toLocaleTimeString('ko', {
                            hour: 'numeric',
                            minute: '2-digit',
                          })}
                        </span>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </div>
          )}
          <div className="insp-body version-list-wrap">
            {error ? (
              <p className="insp-empty">{error}</p>
            ) : !list ? (
              <p className="insp-empty">불러오는 중…</p>
            ) : items.length === 0 ? (
              <p className="insp-empty">
                {namedOnly
                  ? '이름을 붙인 버전이 없습니다.'
                  : '아직 버전이 없습니다. 고치면 몇 분마다 남습니다.'}
              </p>
            ) : (
              <ul className="version-list">
                {items.map((v) => {
                  const at = v.id === CURRENT ? new Date() : new Date((v as Version).createdAt);
                  const day = dayLabel(at);
                  const head = day !== lastDay;
                  lastDay = day;
                  const version = v.id === CURRENT ? null : (v as Version);
                  const people = version?.kind === 'MANUAL' && version.creator ? [] : v.editors;
                  return (
                    <li key={v.id}>
                      {head && <div className="version-day">{day}</div>}
                      <div
                        className={`version-item${selected === v.id ? ' on' : ''}`}
                        role="button"
                        tabIndex={0}
                        aria-pressed={selected === v.id}
                        onClick={() => setSelected(v.id)}
                        onKeyDown={(e) => {
                          // 안쪽 이름 입력칸의 키는 건드리지 않는다
                          if (e.target !== e.currentTarget) return;
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setSelected(v.id);
                          }
                        }}
                      >
                        {renaming === v.id ? (
                          <RenameForm
                            initial={version?.name ?? ''}
                            onDone={(name) => void rename(v.id, name)}
                            onCancel={() => setRenaming(null)}
                          />
                        ) : (
                          <div className="version-name">
                            <span className="strong">
                              {v.id === CURRENT
                                ? '현재 버전'
                                : version!.name || timeLabel(version!.createdAt)}
                            </span>
                            {canRestore && (
                              <button
                                type="button"
                                className="icon-btn xs"
                                title="이 버전 이름 지정"
                                aria-label="이 버전 이름 지정"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setRenaming(v.id);
                                }}
                              >
                                <Pencil size={12} />
                              </button>
                            )}
                          </div>
                        )}
                        {version?.name && (
                          <div className="muted small">{timeLabel(version.createdAt)}</div>
                        )}
                        <ul className="version-editors">
                          {people.map((u) => (
                            <li key={u.id}>
                              <span className="dot" style={{ background: colorFor(u.id) }} />
                              {u.name}
                            </li>
                          ))}
                          {version?.kind === 'MANUAL' && (
                            <li className="muted">
                              {version.creator
                                ? `${version.creator.name} 님이 저장`
                                : '저장한 스냅샷'}
                            </li>
                          )}
                        </ul>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
            {list && list.days !== null && (
              <p className="hint">
                이 ERD의 요금제에서는 최근 {list.days}일의 버전과 이름을 붙인 버전을 볼 수 있습니다.{' '}
                {billing && (
                  <a href="/pricing" target="_blank" rel="noreferrer">
                    요금제 비교
                  </a>
                )}
              </p>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}

function ChangeLegend() {
  return (
    <div className="version-legend">
      <span className="vm-chip added">추가</span>
      <span className="vm-chip changed">수정</span>
      <span className="vm-chip removed">삭제</span>
    </div>
  );
}

function ChangeLine({
  label,
  c,
}: {
  label: string;
  c: { added: number; changed: number; removed: number };
}) {
  const parts = [
    c.added && `${c.added}개 추가`,
    c.changed && `${c.changed}개 수정`,
    c.removed && `${c.removed}개 삭제`,
  ].filter(Boolean);
  if (!parts.length) return null;
  return (
    <p className="version-change">
      <span className="strong">{label}</span> {parts.join(' · ')}
    </p>
  );
}

function RenameForm({
  initial,
  onDone,
  onCancel,
}: {
  initial: string;
  onDone(name: string): void;
  onCancel(): void;
}) {
  const [name, setName] = useState(initial);
  // Enter·Esc 뒤에 따라오는 blur로 두 번 처리하지 않게
  const finished = useRef(false);
  const finish = (fn: () => void) => {
    if (finished.current) return;
    finished.current = true;
    fn();
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    finish(() => onDone(name.trim()));
  };
  return (
    <form className="version-rename" onSubmit={submit} onClick={(e) => e.stopPropagation()}>
      <input
        className="input"
        autoFocus
        maxLength={100}
        value={name}
        placeholder="버전 이름"
        aria-label="버전 이름"
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => e.key === 'Escape' && finish(onCancel)}
        onBlur={() => finish(() => onDone(name.trim()))}
      />
    </form>
  );
}
