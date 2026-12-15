import { deleteEntity } from '@erdhub/domain';
import { useReactFlow } from '@xyflow/react';
import { ArrowDown, ArrowUp, Search, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { run } from './actions';
import { useSession, useSnapshot } from './context';
import { useReadOnly } from './diagram-context';
import { jumpToEntity } from './navigate';
import { SidePanel } from './SidePanel';
import { useUi } from './ui';

type SortKey = 'name' | 'pName';

export function EntityListPanel() {
  const session = useSession();
  const { entities } = useSnapshot();
  const readOnly = useReadOnly() !== null;
  const selected = useUi((s) => s.selection.entityIds);
  const rf = useReactFlow();
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'name', dir: 1 });

  const key = q.trim().toLowerCase();
  const list = [...entities.values()]
    .filter((e) => !key || `${e.name} ${e.pName}`.toLowerCase().includes(key))
    .sort((a, b) => sort.dir * (a[sort.key] || '').localeCompare(b[sort.key] || '', 'ko'));

  const toggle = (k: SortKey) =>
    setSort((s) => ({ key: k, dir: s.key === k ? (s.dir === 1 ? -1 : 1) : 1 }));

  const go = (id: string) => jumpToEntity(rf, id);

  const header = (k: SortKey, label: string) => (
    <th aria-sort={sort.key === k ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}>
      <button type="button" className="th-btn" onClick={() => toggle(k)}>
        {label}
        {sort.key === k && (sort.dir === 1 ? <ArrowUp size={12} /> : <ArrowDown size={12} />)}
      </button>
    </th>
  );

  return (
    <SidePanel title={`엔티티 목록 (${entities.size})`}>
      <label className="search-box">
        <Search size={15} />
        <input
          className="input input-sm"
          placeholder="논리명·물리명 검색"
          aria-label="엔티티 검색"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => e.stopPropagation()}
        />
      </label>
      {list.length === 0 ? (
        <p className="insp-empty">{key ? '검색 결과가 없습니다.' : '엔티티가 없습니다.'}</p>
      ) : (
        <table className="panel-table entity-list">
          <thead>
            <tr>
              {header('name', '논리명')}
              {header('pName', '물리명')}
              <th aria-label="삭제" />
            </tr>
          </thead>
          <tbody>
            {list.map((e) => (
              <tr
                key={e.id}
                className={selected.includes(e.id) ? 'on' : ''}
                onClick={() => go(e.id)}
              >
                <td>{e.name || '—'}</td>
                <td className="mono">{e.pName}</td>
                <td>
                  {!readOnly && (
                    <button
                      type="button"
                      className="icon-btn icon-btn-sm"
                      aria-label={`${e.name || e.pName} 삭제`}
                      onClick={(ev) => {
                        ev.stopPropagation();
                        run(() => deleteEntity(session.doc, e.id));
                      }}
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </SidePanel>
  );
}
