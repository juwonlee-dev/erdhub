import { Link } from 'react-router';
import { useAuth } from '../auth-context';
import { LogoMark } from './Logo';

/** 사업자 정보. 빌드할 때 deploy/.env의 BUSINESS_INFO로 정한다(항목 사이는 |) */
const BUSINESS = ((import.meta.env.VITE_BUSINESS_INFO as string | undefined) ?? '')
  .split('|')
  .map((s) => s.trim())
  .filter(Boolean);
export const GITHUB_URL = 'https://github.com/juwonlee-dev';

export function Footer() {
  const { billing } = useAuth();
  return (
    <footer className="footer">
      <div className="footer-inner">
        <span className="footer-brand">
          <LogoMark size={18} />
          ERDHub{!billing && ' · 개인 비상업용'}
        </span>
        <nav className="footer-links" aria-label="정책">
          <Link to="/pricing">요금제</Link>
          <Link to="/privacy" className="footer-privacy">
            개인정보처리방침
          </Link>
          <Link to="/terms">서비스 이용약관</Link>
          <Link to="/licenses">오픈소스 라이선스</Link>
        </nav>
        <a
          className="footer-gh"
          href={GITHUB_URL}
          target="_blank"
          rel="noopener noreferrer"
          aria-label="깃허브 프로필 juwonlee-dev"
        >
          <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="currentColor">
            <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" />
          </svg>
          juwonlee-dev
        </a>
      </div>
      {BUSINESS.length > 0 && <p className="footer-business">{BUSINESS.join(' · ')}</p>}
    </footer>
  );
}
