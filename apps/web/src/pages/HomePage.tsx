import { CloudOff, Copy, Database, MoreHorizontal, Plus, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useAuth } from '../auth-context';
import { Avatar } from '../components/Avatar';
import { Page } from '../components/Layout';
import { Menu } from '../components/Menu';
import {
  copyDiagram,
  createDiagram,
  DIAGRAM_CREATED,
  deleteDiagram,
  listDiagrams,
  ROLE_LABEL,
  thumbnailUrl,
  type Diagram,
} from '../diagrams';
import { t } from '../i18n';
import { NOTIFIED } from '../notifications';

const dateFmt = new Intl.DateTimeFormat('ko', { dateStyle: 'medium', timeStyle: 'short' });

export function HomePage() {
  const { me } = useAuth();
  const navigate = useNavigate();
  const [list, setList] = useState<Diagram[] | null>(null);
  const [offline, setOffline] = useState(false);
  const [error, setError] = useState('');
  const [seq, setSeq] = useState(0);
  const reload = () => setSeq((n) => n + 1);

  useEffect(() => {
    let alive = true;
    listDiagrams()
      .then((r) => {
        if (!alive) return;
        setList(r.diagrams);
        setOffline(r.offline);
      })
      .catch((e: unknown) => alive && setError(String(e instanceof Error ? e.message : e)));
    return () => {
      alive = false;
    };
  }, [seq]);

  // 오프라인에서 만든 ERD가 서버에 생기거나 새 알림이 오면 목록을 새로
  useEffect(() => {
    const on = () => setSeq((n) => n + 1);
    window.addEventListener(DIAGRAM_CREATED, on);
    window.addEventListener('online', on);
    // 다른 사람이 ERD를 공유하거나 권한을 바꾸면 바로 반영
    window.addEventListener(NOTIFIED, on);
    return () => {
      window.removeEventListener(DIAGRAM_CREATED, on);
      window.removeEventListener('online', on);
      window.removeEventListener(NOTIFIED, on);
    };
  }, []);

  const create = async () => {
    try {
      const d = await createDiagram({
        id: me!.id,
        publicId: me!.publicId,
        name: me!.name,
        avatarUrl: me!.avatarUrl,
      });
      navigate(`/d/${d.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const run = (fn: () => Promise<unknown>) => () => {
    setError('');
    fn().then(reload, (e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  };

  return (
    <Page>
      <div className="page-head">
        <div>
          <h1>{t('home.title')}</h1>
          <p>{t('home.subtitle', { name: me!.name })}</p>
        </div>
        <button type="button" className="btn btn-primary" onClick={() => void create()}>
          <Plus size={16} />
          {t('home.new')}
        </button>
      </div>
      {offline && (
        <p className="alert alert-warning" role="status">
          <CloudOff size={16} /> {t('home.offline')}
        </p>
      )}
      {error && (
        <p className="alert alert-error" role="alert">
          {error}
        </p>
      )}
      {list?.length === 0 && (
        <section className="card empty">
          <div className="icon">
            <Database size={24} />
          </div>
          <h2>{t('home.empty.title')}</h2>
          <p>{t('home.empty.desc')}</p>
          <button
            type="button"
            className="btn btn-primary"
            style={{ marginTop: 8 }}
            onClick={() => void create()}
          >
            <Plus size={16} />
            {t('home.new')}
          </button>
        </section>
      )}
      {list && list.length > 0 && (
        <ul className="diagram-grid">
          {list.map((d) => (
            <li key={d.id} className="card diagram-card">
              <Link to={`/d/${d.id}`} className="diagram-link">
                <span className="diagram-thumb" aria-hidden="true">
                  {thumbnailUrl(d) && <img src={thumbnailUrl(d)!} alt="" loading="lazy" />}
                </span>
                <span className="diagram-name">{d.name}</span>
                {d.description && <span className="diagram-desc">{d.description}</span>}
                {d.owner.id !== me!.id && (
                  <span className="diagram-owner">
                    <Avatar url={d.owner.avatarUrl} name={d.owner.name} size={18} />
                    {d.owner.name}
                  </span>
                )}
                <span className="diagram-meta">
                  {t('home.entities', { n: String(d.entityCount) })} ·{' '}
                  {dateFmt.format(new Date(d.updatedAt))}
                </span>
                <span className="diagram-badges">
                  {d.team && <span className="badge plain">팀 {d.team.name}</span>}
                  {d.role !== 'OWNER' && <span className="badge plain">{ROLE_LABEL[d.role]}</span>}
                  {d.pending && <span className="badge warn">{t('home.pending')}</span>}
                  {d.tags.map((tag) => (
                    <span key={tag} className="badge tag">
                      #{tag}
                    </span>
                  ))}
                </span>
              </Link>
              {!d.pending && (
                <Menu
                  label={`${d.name} 메뉴`}
                  triggerClass="icon-btn diagram-menu"
                  trigger={<MoreHorizontal size={18} />}
                >
                  <button
                    type="button"
                    role="menuitem"
                    className="menu-item"
                    onClick={run(() => copyDiagram(d.id))}
                  >
                    <Copy size={15} /> {t('home.copy')}
                  </button>
                  {d.role === 'OWNER' && (
                    <button
                      type="button"
                      role="menuitem"
                      className="menu-item danger"
                      onClick={() => {
                        if (confirm(t('home.deleteConfirm', { name: d.name }))) {
                          run(() => deleteDiagram(d.id))();
                        }
                      }}
                    >
                      <Trash2 size={15} /> {t('home.delete')}
                    </button>
                  )}
                </Menu>
              )}
            </li>
          ))}
        </ul>
      )}
    </Page>
  );
}
