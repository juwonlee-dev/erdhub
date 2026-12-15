import { Library, Search, X } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Page } from '../components/Layout';
import { PublicDiagramCard } from '../components/PublicDiagramCard';
import { libraryTags, listLibrary, type LibrarySort, type PublicPage } from '../library';

/** 공개 ERD 라이브러리(로그인 없이 볼 수 있다). 검색어·태그·정렬은 주소에 남긴다 */
export function LibraryPage() {
  const [params, setParams] = useSearchParams();
  const q = params.get('q') ?? '';
  const tag = params.get('tag') ?? '';
  const sort: LibrarySort = params.get('sort') === 'recent' ? 'recent' : 'popular';
  const key = `${q}|${tag}|${sort}`;

  const [page, setPage] = useState<{ key: string; data: PublicPage } | null>(null);
  const [error, setError] = useState('');
  const [loadingMore, setLoadingMore] = useState(false);
  const [tags, setTags] = useState<{ tag: string; count: number }[]>([]);
  const [input, setInput] = useState(q);

  useEffect(() => {
    let alive = true;
    listLibrary({ q, tag, sort })
      .then((data) => alive && setPage({ key, data }))
      .catch((e: unknown) => alive && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      alive = false;
    };
  }, [q, tag, sort, key]);

  useEffect(() => {
    libraryTags()
      .then(setTags)
      .catch(() => {});
  }, []);

  const update = (patch: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    setParams(next);
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    update({ q: input.trim() });
  };

  const more = async () => {
    if (!page?.data.nextOffset) return;
    setLoadingMore(true);
    try {
      const next = await listLibrary({ q, tag, sort, offset: page.data.nextOffset });
      setPage({
        key,
        data: { ...next, items: [...page.data.items, ...next.items] },
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoadingMore(false);
    }
  };

  const data = page?.key === key ? page.data : null;

  return (
    <Page>
      <div className="page-head">
        <div>
          <h1>라이브러리</h1>
          <p className="hint">다른 사람들이 공개한 ERD를 둘러보고 사본을 만들어 쓸 수 있습니다.</p>
        </div>
      </div>
      <form className="library-search" role="search" onSubmit={submit}>
        <Search size={18} aria-hidden="true" />
        <input
          className="input"
          type="search"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="이름·설명·태그로 검색"
          aria-label="공개 ERD 검색"
          maxLength={100}
        />
        <button type="submit" className="btn btn-primary">
          검색
        </button>
      </form>
      <div className="library-bar">
        <div className="segmented" role="radiogroup" aria-label="정렬">
          {(
            [
              ['popular', '인기순'],
              ['recent', '최신순'],
            ] as const
          ).map(([v, label]) => (
            <label key={v}>
              <input
                type="radio"
                name="library-sort"
                checked={sort === v}
                onChange={() => update({ sort: v === 'popular' ? '' : v })}
              />
              {label}
            </label>
          ))}
        </div>
        {(q || tag) && (
          <span className="library-filter">
            {q && <>“{q}”</>} {tag && <span className="badge tag">#{tag}</span>}
            <button
              type="button"
              className="icon-btn sm"
              aria-label="검색 조건 지우기"
              onClick={() => {
                setInput('');
                update({ q: '', tag: '' });
              }}
            >
              <X size={14} />
            </button>
          </span>
        )}
        {data && <span className="hint library-count">{data.total.toLocaleString()}개</span>}
      </div>
      {tags.length > 0 && (
        <nav className="tag-cloud" aria-label="인기 태그">
          {tags.map((t) => (
            <Link
              key={t.tag}
              to={`/library?tag=${encodeURIComponent(t.tag)}`}
              className={`badge tag${t.tag === tag ? ' on' : ''}`}
            >
              #{t.tag} <span className="muted">{t.count}</span>
            </Link>
          ))}
        </nav>
      )}
      {error && (
        <p className="alert alert-error" role="alert">
          {error}
        </p>
      )}
      {!data ? (
        !error && <p className="hint">불러오는 중…</p>
      ) : data.items.length === 0 ? (
        <section className="card empty">
          <div className="icon">
            <Library size={22} />
          </div>
          <h2>{q || tag ? '찾는 ERD가 없습니다' : '아직 공개된 ERD가 없습니다'}</h2>
          <p>ERD 상단의 공유 버튼에서 공개 범위를 “공개”로 바꾸면 여기에 보입니다.</p>
        </section>
      ) : (
        <>
          <ul className="diagram-grid">
            {data.items.map((d) => (
              <PublicDiagramCard key={d.id} d={d} />
            ))}
          </ul>
          {data.nextOffset !== null && (
            <div className="load-more">
              <button
                type="button"
                className="btn"
                disabled={loadingMore}
                onClick={() => void more()}
              >
                더 보기
              </button>
            </div>
          )}
        </>
      )}
    </Page>
  );
}
