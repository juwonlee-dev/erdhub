import { CircleAlert } from 'lucide-react';
import { Navigate, useSearchParams } from 'react-router';
import { loginUrl } from '../api';
import googleG from '../assets/google-g.png';
import { useAuth } from '../auth-context';
import { LogoMark } from '../components/Logo';
import { t, type MessageKey } from '../i18n';

const ERRORS = ['expired', 'cancelled', 'unverified', 'suspended', 'failed'];

export function LoginPage() {
  const { me } = useAuth();
  const [params] = useSearchParams();
  const returnTo = params.get('returnTo') ?? '/';
  const error = params.get('error');
  if (me)
    return (
      <Navigate
        to={returnTo.startsWith('/') && !returnTo.startsWith('//') ? returnTo : '/'}
        replace
      />
    );

  return (
    <main className="auth-page">
      <section className="card auth-card">
        <LogoMark size={44} />
        <div>
          <h1>{t('login.title')}</h1>
          <p className="sub">{t('login.subtitle')}</p>
        </div>
        {error && (
          <p className="alert alert-error" role="alert">
            <CircleAlert size={18} style={{ flex: 'none', marginTop: 1 }} />
            {t(`login.error.${ERRORS.includes(error) ? error : 'failed'}` as MessageKey)}
          </p>
        )}
        <a className="google-btn" href={loginUrl(returnTo)}>
          <img src={googleG} width="20" height="20" alt="" />
          {t('login.google')}
        </a>
        <p className="foot">{t('login.foot')}</p>
      </section>
    </main>
  );
}
