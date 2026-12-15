import { Library, Search } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useNavigate } from 'react-router';
import { api } from '../api';
import type { Diagram } from '../diagrams';

/**
 * 헤더의 ERD 검색(Ctrl+K): 내가 볼 수 있는 ERD(내 것·공유받은 것·팀)를 이름·설명·태그로 찾고,
 * 없으면 라이브러리 검색으로 넘어간다
 */
export function DiagramSearch() {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [found, setFound] = useState<{ q: string; list: Diagram[] } | null>(null);
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [open]);

  // 입력이 멈추면 찾는다
  const term = q.trim();
  useEffect(() => {
    if (!term) return;
    let alive = true;
    const timer = setTimeout(() => {
      api<{ diagrams: Diagram[] }>(`/api/diagrams?q=${encodeURIComponent(term)}`)
        .then((r) => {
          if (!alive) return;
          setFound({ q: term, list: r.diagrams });
          setActive(0);
        })
        .catch(() => {});
    }, 200);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [term]);

  const results = term && found?.q === term ? found.list : [];
  const go = (path: string) => {
    setOpen(false);
    setQ('');
    void navigate(path);
  };
  // 결과 + 마지막 "라이브러리에서 찾기"
  const count = results.length + (term ? 1 : 0);
  const pick = (i: number) =>
    i < results.length ? go(`/d/${results[i]!.id}`) : go(`/library?q=${encodeURIComponent(term)}`);

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') setOpen(false);
    else if (e.key === 'ArrowDown' && count) {
      e.preventDefault();
      setActive((a) => (a + 1) % count);
    } else if (e.key === 'ArrowUp' && count) {
      e.preventDefault();
      setActive((a) => (a - 1 + count) % count);
    } else if (e.key === 'Enter' && count) {
      e.preventDefault();
      pick(Math.min(active, count - 1));
    }
  };

  return (
    <div className="menu diagram-search" ref={root}>
      <button
        type="button"
        className="icon-btn"
        aria-label="ERD 검색 (Ctrl+K)"
        title="ERD 검색 (Ctrl+K)"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <Search size={18} />
      </button>
      {open && (
        <div className="menu-panel search-panel" role="dialog" aria-label="ERD 검색">
          <input
            className="input"
            type="search"
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder="ERD 이름·태그"
            aria-label="ERD 검색어"
            role="combobox"
            aria-expanded={count > 0}
            aria-controls="diagram-search-list"
            maxLength={100}
          />
          {term && (
            <ul id="diagram-search-list" role="listbox" className="search-list">
              {results.map((d, i) => (
                <li key={d.id} role="option" aria-selected={i === active}>
                  <button
                    type="button"
                    className={i === active ? 'active' : ''}
                    onMouseEnter={() => setActive(i)}
                    onClick={() => pick(i)}
                  >
                    <span className="strong">{d.name}</span>
                    <span className="muted">
                      {d.team ? `팀 ${d.team.name}` : d.owner.name} · 엔티티 {d.entityCount}개
                    </span>
                  </button>
                </li>
              ))}
              {found?.q === term && results.length === 0 && (
                <li className="search-empty">내 ERD에서 찾지 못했습니다.</li>
              )}
              <li role="option" aria-selected={active === results.length}>
                <button
                  type="button"
                  className={active === results.length ? 'active' : ''}
                  onMouseEnter={() => setActive(results.length)}
                  onClick={() => pick(results.length)}
                >
                  <Library size={15} /> 라이브러리에서 “{term}” 찾기
                </button>
              </li>
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
