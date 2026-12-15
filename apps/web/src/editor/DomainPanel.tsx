import {
  createDomain,
  deleteDomain,
  importDomains,
  nameWithNumbering,
  toPlain,
  updateDomain,
  type DomainData,
  type DomainPatch,
} from '@erdhub/domain';
import { Download, Plus, Search, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import * as Y from 'yjs';
import { useAuth } from '../auth-context';
import { diagramState, listDiagrams, type Diagram } from '../diagrams';
import { run } from './actions';
import { useSession, useSnapshot } from './context';
import { useDiagram, useReadOnly } from './diagram-context';
import { SidePanel } from './SidePanel';
import { useUi } from './ui';

/** 포커스를 잃거나 Enter일 때 저장하는 칸 */
function DomainInput({
  value,
  label,
  onCommit,
}: {
  value: string;
  label: string;
  onCommit(v: string): void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft !== null && draft !== value) onCommit(draft);
    setDraft(null);
  };
  return (
    <input
      className="input input-sm"
      aria-label={label}
      value={draft ?? value}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') commit();
        if (e.key === 'Escape') setDraft(null);
      }}
    />
  );
}

export function DomainPanel() {
  const session = useSession();
  const { domains, entities } = useSnapshot();
  const readOnly = useReadOnly() !== null;
  const [q, setQ] = useState('');

  const usage = useMemo(() => {
    const n = new Map<string, number>();
    for (const e of entities.values()) {
      for (const c of e.columns) if (c.domainId) n.set(c.domainId, (n.get(c.domainId) ?? 0) + 1);
    }
    return n;
  }, [entities]);
  const key = q.trim().toLowerCase();
  const list = domains
    .filter((d) => !key || `${d.name} ${d.type}`.toLowerCase().includes(key))
    .sort((a, b) => a.name.localeCompare(b.name, 'ko'));

  const patch = (d: DomainData, p: DomainPatch) => run(() => updateDomain(session.doc, d.id, p));

  return (
    <SidePanel title="도메인" wide>
      <div className="panel-toolbar">
        <label className="search-box">
          <Search size={15} />
          <input
            className="input input-sm"
            placeholder="이름·타입 검색"
            aria-label="도메인 검색"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => e.stopPropagation()}
          />
        </label>
        <button
          type="button"
          className="btn btn-sm btn-primary"
          disabled={readOnly}
          onClick={() =>
            run(() =>
              createDomain(session.doc, {
                name: nameWithNumbering(
                  '새도메인',
                  domains.map((d) => d.name),
                ),
              }),
            )
          }
        >
          <Plus size={14} /> 추가
        </button>
      </div>
      <p className="hint">값을 바꾸면 이 도메인을 쓰는 모든 컬럼에 바로 적용됩니다.</p>
      {list.length === 0 ? (
        <p className="insp-empty">{key ? '검색 결과가 없습니다.' : '도메인이 없습니다.'}</p>
      ) : (
        <fieldset className="plain-fieldset" disabled={readOnly}>
          <table className="panel-table">
            <thead>
              <tr>
                <th>이름</th>
                <th>타입</th>
                <th>기본값</th>
                <th aria-label="사용" />
                <th aria-label="삭제" />
              </tr>
            </thead>
            <tbody>
              {list.map((d) => (
                <tr key={d.id}>
                  <td>
                    <DomainInput
                      label="도메인 이름"
                      value={d.name}
                      onCommit={(name) => patch(d, { name })}
                    />
                  </td>
                  <td>
                    <DomainInput
                      label={`${d.name} 타입`}
                      value={d.type}
                      onCommit={(type) => patch(d, { type })}
                    />
                  </td>
                  <td>
                    <DomainInput
                      label={`${d.name} 기본값`}
                      value={d.default}
                      onCommit={(v) => patch(d, { default: v })}
                    />
                  </td>
                  <td className="num" title="이 도메인을 쓰는 컬럼 수">
                    {usage.get(d.id) ?? 0}
                  </td>
                  <td>
                    <button
                      type="button"
                      className="icon-btn icon-btn-sm"
                      aria-label={`${d.name} 삭제`}
                      onClick={() => run(() => deleteDomain(session.doc, d.id))}
                    >
                      <Trash2 size={14} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </fieldset>
      )}
      {!readOnly && <LoadFromAnother />}
    </SidePanel>
  );
}

/** 다른 ERD의 도메인 가져오기(이름이 없는 것만) */
function LoadFromAnother() {
  const session = useSession();
  const { me } = useAuth();
  const current = useDiagram()?.diagram.id;
  const toast = useUi((s) => s.toast);
  const [list, setList] = useState<Diagram[] | null>(null);
  const [pick, setPick] = useState('');
  if (!me) return null;

  const open = () =>
    listDiagrams()
      .then((r) => setList(r.diagrams.filter((d) => d.id !== current && !d.pending)))
      .catch(() => toast('ERD 목록을 불러오지 못했습니다.', { tone: 'error' }));

  const load = async () => {
    try {
      const doc = new Y.Doc();
      Y.applyUpdate(doc, await diagramState(pick));
      const n = importDomains(session.doc, toPlain(doc).domains);
      toast(
        n ? `도메인 ${n}개를 가져왔습니다.` : '새로 가져올 도메인이 없습니다(이름이 모두 있음).',
      );
      setList(null);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), { tone: 'error' });
    }
  };

  return (
    <section className="insp-section">
      <h3>다른 ERD에서 가져오기</h3>
      {list === null ? (
        <div className="panel-actions">
          <button type="button" className="btn btn-sm" onClick={() => void open()}>
            <Download size={14} /> ERD 고르기
          </button>
        </div>
      ) : (
        <div className="panel-toolbar">
          <select
            className="input input-sm"
            aria-label="가져올 ERD"
            value={pick}
            onChange={(e) => setPick(e.target.value)}
          >
            <option value="">ERD 선택…</option>
            {list.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn btn-sm btn-primary"
            disabled={!pick}
            onClick={() => void load()}
          >
            가져오기
          </button>
        </div>
      )}
    </section>
  );
}
