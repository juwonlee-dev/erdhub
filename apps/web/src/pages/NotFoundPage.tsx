import { Link } from 'react-router';
import { Page } from '../components/Layout';
import { t } from '../i18n';

export function NotFoundPage() {
  return (
    <Page>
      <div className="not-found">
        <div className="code">404</div>
        <h1>{t('notFound.title')}</h1>
        <p className="hint">{t('notFound.desc')}</p>
        <Link to="/" className="btn">
          {t('notFound.home')}
        </Link>
      </div>
    </Page>
  );
}
