import { Search } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { adminUsers, type AdminUserRow } from '../../admin';
import { Avatar } from '../../components/Avatar';
import { timeAgo } from '../../editor/time';

const FILTERS = [
  ['all', '전체'],
  ['suspended', '정지됨'],
  ['admin', '관리자'],
] as const;

/** 가입자 목록: 검색(이름·이메일·공개 ID), 정지·관리자 필터 */
export function AdminUsers() {
  const [params, setParams] = useSearchParams();
  const q = params.get('q') ?? '';
  const filter = params.get('filter') ?? 'all';
  const key = `${q}|${filter}`;
  const [data, setData] = useState<{
    key: string;
    users: AdminUserRow[];
    total: number;
    next: number | null;
  } | null>(null);
  const [error, setError] = useState('');
  const [input, setInput] = useState(q);

  useEffect(() => {
    let alive = true;
    adminUsers({ q, filter })
      .then((r) => alive && setData({ key, users: r.users, total: r.total, next: r.nextOffset }))
      .catch((e: unknown) => alive && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      alive = false;
    };
  }, [q, filter, key]);

  const set = (patch: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v && v !== 'all') next.set(k, v);
      else next.delete(k);
    }
    setParams(next);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    set({ q: input.trim() });
  };
  const more = () =>
    data?.next != null &&
    adminUsers({ q, filter, offset: data.next })
      .then((r) => setData({ ...data, users: [...data.users, ...r.users], next: r.nextOffset }))
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));

  const shown = data?.key === key ? data : null;
  return (
    <div className="stack">
      <h1>사용자</h1>
      <div className="admin-toolbar">
        <form className="library-search" role="search" onSubmit={submit}>
          <Search size={18} aria-hidden="true" />
          <input
            className="input"
            type="search"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="이름·이메일·공개 ID·주문번호"
            aria-label="사용자 검색"
          />
          <button type="submit" className="btn">
            검색
          </button>
        </form>
        <div className="segmented" role="radiogroup" aria-label="필터">
          {FILTERS.map(([v, label]) => (
            <label key={v}>
              <input
                type="radio"
                name="user-filter"
                checked={filter === v}
                onChange={() => set({ filter: v })}
              />
              {label}
            </label>
          ))}
        </div>
        {shown && <span className="hint">{shown.total.toLocaleString()}명</span>}
      </div>
      {error && <p className="alert alert-error">{error}</p>}
      {shown && (
        <div className="card table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>사용자</th>
                <th>이메일</th>
                <th className="num">ERD</th>
                <th className="num">기기</th>
                <th>마지막 접속</th>
                <th>가입</th>
              </tr>
            </thead>
            <tbody>
              {shown.users.map((u) => (
                <tr key={u.id}>
                  <td>
                    <Link to={`/admin/users/${u.id}`} className="user-cell">
                      <Avatar url={u.avatarUrl} name={u.name} size={24} />
                      <span>
                        {u.name} <span className="muted">@{u.publicId}</span>
                      </span>
                      {u.isAdmin && <span className="badge">관리자</span>}
                      {u.suspendedAt && <span className="badge danger">정지</span>}
                    </Link>
                  </td>
                  <td className="muted">{u.email}</td>
                  <td className="num">{u.diagramCount}</td>
                  <td className="num">{u.sessionCount}</td>
                  <td>{u.lastSeenAt ? timeAgo(Date.parse(u.lastSeenAt)) : '-'}</td>
                  <td>{new Date(u.createdAt).toLocaleDateString('ko')}</td>
                </tr>
              ))}
              {shown.users.length === 0 && (
                <tr>
                  <td colSpan={6} className="hint">
                    찾는 사용자가 없습니다.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      {shown?.next != null && (
        <div className="load-more">
          <button type="button" className="btn" onClick={() => void more()}>
            더 보기
          </button>
        </div>
      )}
    </div>
  );
}
