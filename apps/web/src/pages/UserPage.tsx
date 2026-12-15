import { AtSign, CalendarDays } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useParams } from 'react-router';
import { api, ApiError, type PublicUser } from '../api';
import { Avatar } from '../components/Avatar';
import { Page } from '../components/Layout';
import { t } from '../i18n';
import { NotFoundPage } from './NotFoundPage';
import { PublicDiagramCard } from '../components/PublicDiagramCard';
import { userDiagrams, type PublicPage } from '../library';

export function UserPage() {
  const { publicId = '' } = useParams();
  const [state, setState] = useState<{
    id: string;
    user: PublicUser | null;
    error?: string | undefined;
  }>();

  useEffect(() => {
    let alive = true;
    api<{ user: PublicUser }>(`/api/users/${encodeURIComponent(publicId)}`)
      .then((r) => alive && setState({ id: publicId, user: r.user }))
      .catch((e: unknown) => {
        if (!alive) return;
        const notFound = e instanceof ApiError && e.status === 404;
        setState({ id: publicId, user: null, error: notFound ? undefined : (e as Error).message });
      });
    return () => {
      alive = false;
    };
  }, [publicId]);

  if (!state || state.id !== publicId) return null;
  if (!state.user && !state.error) return <NotFoundPage />;
  if (!state.user)
    return (
      <Page>
        <p className="alert alert-error">{state.error}</p>
      </Page>
    );
  const u = state.user;
  return (
    <Page>
      <div className="stack">
        <section className="card profile-hero">
          <Avatar url={u.avatarUrl} name={u.name} size={96} />
          <div className="meta">
            <h1>{u.name}</h1>
            <div className="handle">
              <span>
                <AtSign size={14} />
                {u.publicId}
              </span>
              <span>
                <CalendarDays size={14} />
                {t('user.joined', { date: new Date(u.createdAt).toLocaleDateString('ko-KR') })}
              </span>
            </div>
            {u.about && <p className="about">{u.about}</p>}
          </div>
        </section>
        <section className="card">
          <div className="card-head">
            <h2>{t('user.erds')}</h2>
          </div>
          <div className="card-body">
            <UserDiagrams publicId={u.publicId} />
          </div>
        </section>
      </div>
    </Page>
  );
}

/** 이 사람이 공개한 ERD */
function UserDiagrams({ publicId }: { publicId: string }) {
  const [page, setPage] = useState<PublicPage | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    userDiagrams(publicId)
      .then((p) => alive && setPage(p))
      .catch((e: unknown) => alive && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      alive = false;
    };
  }, [publicId]);
  const more = () =>
    page?.nextOffset &&
    userDiagrams(publicId, page.nextOffset)
      .then((p) => setPage({ ...p, items: [...page.items, ...p.items] }))
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));

  if (error) return <p className="alert alert-error">{error}</p>;
  if (!page) return <p className="hint">불러오는 중…</p>;
  if (!page.items.length) return <p className="hint">{t('user.erds.empty')}</p>;
  return (
    <>
      <ul className="diagram-grid">
        {page.items.map((d) => (
          <PublicDiagramCard key={d.id} d={d} showOwner={false} />
        ))}
      </ul>
      {page.nextOffset !== null && (
        <div className="load-more">
          <button type="button" className="btn" onClick={() => void more()}>
            더 보기
          </button>
        </div>
      )}
    </>
  );
}
