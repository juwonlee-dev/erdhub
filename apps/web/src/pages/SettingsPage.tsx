import { CircleAlert, CircleCheck, ExternalLink, Trash2 } from 'lucide-react';
import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router';
import { api, ApiError, type Me } from '../api';
import { useAuth } from '../auth-context';
import { Avatar } from '../components/Avatar';
import { Page } from '../components/Layout';
import { THEME_ICON } from '../components/theme-icons';
import { t } from '../i18n';
import { THEME_PREFS } from '../theme';
import { useThemePref } from '../theme-context';

type Fields = Pick<Me, 'publicId' | 'name' | 'about' | 'wheelMode'>;
type Status =
  { kind: 'idle' | 'saving' | 'saved' } | { kind: 'error'; message: string; field?: string };

const pick = (u: Me): Fields => ({
  publicId: u.publicId,
  name: u.name,
  about: u.about,
  wheelMode: u.wheelMode,
});

export function SettingsPage() {
  const { me, setMe } = useAuth();
  // RequireAuth 안에서만 렌더링되므로 me는 항상 있다
  const user = me!;
  const [form, setForm] = useState<Fields>(() => pick(user));
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const dirty = (Object.keys(form) as (keyof Fields)[]).some((k) => form[k] !== user[k]);

  const set = <K extends keyof Fields>(k: K, v: Fields[K]) => {
    setForm((f) => ({ ...f, [k]: v }));
    if (status.kind !== 'saving') setStatus({ kind: 'idle' });
  };

  async function save(e: FormEvent) {
    e.preventDefault();
    setStatus({ kind: 'saving' });
    try {
      const r = await api<{ user: Me }>('/api/me', { method: 'PATCH', json: form });
      setMe(r.user);
      setForm(pick(r.user));
      setStatus({ kind: 'saved' });
    } catch (err) {
      setStatus({
        kind: 'error',
        message: (err as Error).message,
        ...(err instanceof ApiError && err.field ? { field: err.field } : {}),
      });
    }
  }

  const errorOf = (field: string) =>
    status.kind === 'error' && status.field === field ? status.message : undefined;

  return (
    <Page narrow>
      <div className="page-head">
        <div>
          <h1>{t('settings.title')}</h1>
          <p>{t('settings.subtitle')}</p>
        </div>
      </div>

      <div className="stack">
        <form className="card" onSubmit={(e) => void save(e)} noValidate>
          <div className="card-head">
            <h2>{t('profile.section')}</h2>
            <p>{t('profile.section.desc')}</p>
          </div>
          <div className="card-body">
            <div className="identity">
              <Avatar url={user.avatarUrl} name={user.name} size={56} />
              <div className="text">
                <div className="name">{user.name}</div>
                <div className="hint">{t('profile.photo.hint')}</div>
              </div>
            </div>

            <Field id="publicId" label={t('profile.publicId')} error={errorOf('publicId')}>
              <div className="input-group" aria-invalid={!!errorOf('publicId')}>
                <span className="addon">/u/</span>
                <input
                  id="publicId"
                  className="input"
                  value={form.publicId}
                  onChange={(e) => set('publicId', e.target.value)}
                  autoCapitalize="off"
                  spellCheck={false}
                  required
                />
              </div>
              <div className="hint-row">
                <span className="hint">{t('profile.publicId.hint')}</span>
                <Link className="hint" to={`/u/${user.publicId}`}>
                  {t('profile.publicId.view')} <ExternalLink size={12} />
                </Link>
              </div>
            </Field>

            <div className="field-row">
              <Field id="name" label={t('profile.name')} error={errorOf('name')}>
                <input
                  id="name"
                  className="input"
                  value={form.name}
                  onChange={(e) => set('name', e.target.value)}
                  maxLength={50}
                  aria-invalid={!!errorOf('name')}
                  required
                />
              </Field>
              <Field id="email" label={t('profile.email')}>
                <input id="email" className="input" value={user.email} disabled />
                <span className="hint">{t('profile.email.hint')}</span>
              </Field>
            </div>

            <Field id="about" label={t('profile.about')} error={errorOf('about')}>
              <textarea
                id="about"
                className="textarea"
                value={form.about}
                onChange={(e) => set('about', e.target.value)}
                placeholder={t('profile.about.placeholder')}
                maxLength={500}
                rows={3}
              />
              <span className="hint" style={{ textAlign: 'right' }}>
                {form.about.length}/500
              </span>
            </Field>

            <div className="setting-row">
              <div className="text">
                <div className="label">{t('prefs.wheel')}</div>
                <div className="hint">{t('prefs.wheel.desc')}</div>
              </div>
              <div className="segmented" role="radiogroup" aria-label={t('prefs.wheel')}>
                {(['SCROLL', 'ZOOM'] as const).map((m) => (
                  <label key={m}>
                    <input
                      type="radio"
                      name="wheel"
                      checked={form.wheelMode === m}
                      onChange={() => set('wheelMode', m)}
                    />
                    {t(`prefs.wheel.${m}`)}
                  </label>
                ))}
              </div>
            </div>
          </div>
          <div className="card-foot">
            {status.kind === 'saved' && (
              <span className="status ok" role="status">
                <CircleCheck size={16} />
                {t('profile.saved')}
              </span>
            )}
            {status.kind === 'error' && !status.field && (
              <span className="status error" role="alert">
                <CircleAlert size={16} />
                {status.message}
              </span>
            )}
            <button
              type="button"
              className="btn btn-ghost"
              disabled={!dirty || status.kind === 'saving'}
              onClick={() => {
                setForm(pick(user));
                setStatus({ kind: 'idle' });
              }}
            >
              {t('profile.reset')}
            </button>
            <button className="btn btn-primary" disabled={!dirty || status.kind === 'saving'}>
              {status.kind === 'saving' ? t('profile.saving') : t('profile.save')}
            </button>
          </div>
        </form>

        <ThemeCard />
        <section className="card">
          <div className="card-head">
            <h2>AI 연결(MCP)</h2>
            <p>Claude Code·Codex·Cursor 같은 AI 도구가 내 ERD를 읽고 고칠 수 있게 연결합니다.</p>
          </div>
          <div className="card-body">
            <Link className="btn" to="/settings/ai" style={{ justifySelf: 'start' }}>
              연결 방법·토큰 관리
            </Link>
          </div>
        </section>
        <DeleteAccountCard publicId={user.publicId} />
      </div>
    </Page>
  );
}

function Field({
  id,
  label,
  error,
  children,
}: {
  id: string;
  label: string;
  error?: string | undefined;
  children: ReactNode;
}) {
  return (
    <div className="field">
      <label className="label" htmlFor={id}>
        {label}
      </label>
      {children}
      {error && (
        <span className="field-error" role="alert">
          <CircleAlert size={14} />
          {error}
        </span>
      )}
    </div>
  );
}

function ThemeCard() {
  const { pref, setPref } = useThemePref();
  return (
    <section className="card">
      <div className="card-head">
        <h2>{t('prefs.section')}</h2>
        <p>{t('prefs.section.desc')}</p>
      </div>
      <div className="card-body">
        <div className="setting-row">
          <div className="text">
            <div className="label">{t('theme.label')}</div>
            <div className="hint">{t('prefs.theme.desc')}</div>
          </div>
          <div className="segmented" role="radiogroup" aria-label={t('theme.label')}>
            {THEME_PREFS.map((p) => {
              const Icon = THEME_ICON[p];
              return (
                <label key={p}>
                  <input
                    type="radio"
                    name="theme"
                    checked={pref === p}
                    onChange={() => setPref(p)}
                  />
                  <Icon size={15} />
                  {t(`theme.${p}`)}
                </label>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}

function DeleteAccountCard({ publicId }: { publicId: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function remove() {
    setBusy(true);
    try {
      await api('/api/me', { method: 'DELETE', json: { confirmPublicId: confirm } });
      // 전체 새로고침으로 이동: 메모리에 남은 계정 데이터도 함께 비운다
      window.location.replace('/login');
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <section className="card danger">
      <div className="card-head">
        <h2>{t('account.section')}</h2>
        <p>{t('account.section.desc')}</p>
      </div>
      <div className="card-body">
        <div className="setting-row">
          <div className="text">
            <div className="label">{t('account.delete')}</div>
            <div className="hint">{t('account.delete.desc')}</div>
          </div>
          <button
            type="button"
            className="btn btn-danger-outline"
            onClick={() => {
              setConfirm('');
              setError(undefined);
              dialog.current?.showModal();
            }}
          >
            <Trash2 size={16} />
            {t('account.delete')}
          </button>
        </div>
      </div>

      <dialog ref={dialog} className="dialog" aria-labelledby="delete-title">
        <form
          method="dialog"
          onSubmit={(e) => {
            e.preventDefault();
            if (confirm === publicId) void remove();
          }}
        >
          <div className="dialog-body">
            <h2 id="delete-title">{t('account.delete')}</h2>
            <p>{t('account.delete.desc')}</p>
            <label className="field">
              <span className="hint">{t('account.delete.confirm', { id: publicId })}</span>
              <input
                className="input"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                placeholder={publicId}
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
              />
            </label>
            {error && (
              <p className="alert alert-error" role="alert">
                {error}
              </p>
            )}
          </div>
          <div className="dialog-foot">
            <button type="button" className="btn" onClick={() => dialog.current?.close()}>
              {t('account.delete.cancel')}
            </button>
            <button className="btn btn-danger" disabled={confirm !== publicId || busy}>
              {t('account.delete.submit')}
            </button>
          </div>
        </form>
      </dialog>
    </section>
  );
}
