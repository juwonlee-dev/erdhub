import { snapshotFile } from '@erdhub/domain';
import { Camera, CopyPlus, FileJson, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import * as Y from 'yjs';
import { Avatar } from '../components/Avatar';
import {
  createSnapshot,
  deleteSnapshot,
  listSnapshots,
  restoreSnapshot,
  snapshotState,
  type Snapshot,
} from '../diagrams';
import { useDiagram, useReadOnly } from './diagram-context';
import { download, safeName } from './files';
import { SidePanel } from './SidePanel';
import { useUi } from './ui';

export function SnapshotPanel() {
  const diagram = useDiagram()?.diagram;
  const canEdit = useReadOnly() !== 'role';
  const toast = useUi((s) => s.toast);
  const navigate = useNavigate();
  const [list, setList] = useState<Snapshot[] | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const id = diagram?.id;
  const offline = !!diagram?.pending;

  useEffect(() => {
    if (!id || offline) return;
    let alive = true;
    listSnapshots(id)
      .then((s) => alive && setList(s))
      .catch(() => alive && setList([]));
    return () => {
      alive = false;
    };
  }, [id, offline]);

  if (!diagram || !id) return null;

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const label = (s: Snapshot) => s.name || new Date(s.createdAt).toLocaleString('ko');

  return (
    <SidePanel title="스냅샷">
      {offline ? (
        <p className="insp-empty">서버에 저장된 뒤에 쓸 수 있습니다.</p>
      ) : (
        <>
          <p className="hint">
            지금 상태를 이름 붙여 보관합니다. 복원하면 원본은 그대로 두고 새 ERD로 만듭니다.
          </p>
          {canEdit && (
            <form
              className="panel-toolbar"
              onSubmit={(e) => {
                e.preventDefault();
                void run(async () => {
                  const s = await createSnapshot(id, name.trim());
                  setList((l) => [s, ...(l ?? [])]);
                  setName('');
                  toast('스냅샷을 만들었습니다.');
                });
              }}
            >
              <input
                className="input input-sm"
                placeholder="이름(선택)"
                aria-label="스냅샷 이름"
                maxLength={100}
                value={name}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => e.stopPropagation()}
              />
              <button className="btn btn-sm btn-primary" disabled={busy}>
                <Camera size={14} /> 만들기
              </button>
            </form>
          )}
          {list === null ? (
            <p className="insp-empty">불러오는 중…</p>
          ) : list.length === 0 ? (
            <p className="insp-empty">스냅샷이 없습니다.</p>
          ) : (
            <ul className="panel-list snapshot-list">
              {list.map((s) => (
                <li key={s.id}>
                  <span className="grow">
                    <span className="strong">{label(s)}</span>
                    <span className="muted">
                      {s.creator && (
                        <Avatar url={s.creator.avatarUrl} name={s.creator.name} size={16} />
                      )}
                      {s.creator?.name ?? '알 수 없음'} · 엔티티 {s.entityCount}개
                      {s.name && ` · ${new Date(s.createdAt).toLocaleString('ko')}`}
                    </span>
                  </span>
                  <span className="panel-row-actions">
                    {canEdit && (
                      <button
                        type="button"
                        className="icon-btn icon-btn-sm"
                        title="새 ERD로 복원"
                        aria-label={`${label(s)} 새 ERD로 복원`}
                        disabled={busy}
                        onClick={() =>
                          void run(async () => {
                            const d = await restoreSnapshot(id, s.id);
                            navigate(`/d/${d.id}`);
                            toast(`[${d.name}]으로 복원했습니다.`);
                          })
                        }
                      >
                        <CopyPlus size={15} />
                      </button>
                    )}
                    <button
                      type="button"
                      className="icon-btn icon-btn-sm"
                      title="JSON 다운로드"
                      aria-label={`${label(s)} JSON 다운로드`}
                      disabled={busy}
                      onClick={() =>
                        void run(async () => {
                          const tmp = new Y.Doc();
                          Y.applyUpdate(tmp, await snapshotState(id, s.id));
                          const file = snapshotFile(tmp, `${diagram.name} - ${label(s)}`);
                          download(
                            `${safeName(file.name)}-snapshot.json`,
                            JSON.stringify(file, null, 2),
                            'application/json',
                          );
                        })
                      }
                    >
                      <FileJson size={15} />
                    </button>
                    {canEdit && (
                      <button
                        type="button"
                        className="icon-btn icon-btn-sm"
                        title="삭제"
                        aria-label={`${label(s)} 삭제`}
                        disabled={busy}
                        onClick={() => {
                          if (!confirm(`[${label(s)}] 스냅샷을 삭제할까요?`)) return;
                          void run(async () => {
                            await deleteSnapshot(id, s.id);
                            setList((l) => (l ?? []).filter((x) => x.id !== s.id));
                          });
                        }}
                      >
                        <Trash2 size={15} />
                      </button>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </SidePanel>
  );
}
