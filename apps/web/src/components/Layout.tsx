import { Library, Tag } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link, Outlet, useLocation } from 'react-router';
import { useAuth } from '../auth-context';
import { t } from '../i18n';
import { DiagramSearch } from './DiagramSearch';
import { LogoMark } from './Logo';
import { Footer } from './Footer';
import { NotificationBell } from './NotificationBell';
import { UserMenu } from './UserMenu';

export function Layout() {
  const { me } = useAuth();
  const { pathname } = useLocation();
  return (
    <div className="app">
      <header className="header">
        <div className="header-inner">
          <Link to="/" className="logo">
            <LogoMark />
            {t('app.name')}
          </Link>
          <div className="header-actions">
            <Link to="/library" className="btn btn-ghost btn-sm" aria-label="라이브러리">
              <span className="hide-mobile">라이브러리</span>
              <Library size={18} className="only-mobile" aria-hidden="true" />
            </Link>
            {me && (
              <Link to="/teams" className="btn btn-ghost btn-sm">
                팀
              </Link>
            )}
            <Link to="/pricing" className="btn btn-ghost btn-sm" aria-label="요금제">
              <span className="hide-mobile">요금제</span>
              <Tag size={18} className="only-mobile" aria-hidden="true" />
            </Link>
            {me && <DiagramSearch />}
            {me && <NotificationBell />}
            {me && <UserMenu me={me} />}
            {me === null && pathname !== '/login' && (
              <Link to="/login" className="btn btn-sm">
                {t('nav.login')}
              </Link>
            )}
          </div>
        </div>
      </header>
      <Outlet />
      <Footer />
    </div>
  );
}

/** 일반 페이지 본문 폭·여백 */
export function Page({ children, narrow }: { children: ReactNode; narrow?: boolean }) {
  return <main className={narrow ? 'main narrow' : 'main'}>{children}</main>;
}
