import { Bot, CreditCard, LogOut, Settings, Shield, UserRound } from 'lucide-react';
import { Link, useNavigate } from 'react-router';
import type { Me } from '../api';
import { useAuth } from '../auth-context';
import { t } from '../i18n';
import { THEME_PREFS } from '../theme';
import { useThemePref } from '../theme-context';
import { Avatar } from './Avatar';
import { Menu } from './Menu';
import { THEME_ICON } from './theme-icons';

export function UserMenu({ me }: { me: Me }) {
  const { logout, billing } = useAuth();
  const navigate = useNavigate();
  const { pref, setPref } = useThemePref();
  return (
    <Menu
      label={t('nav.userMenu')}
      trigger={<Avatar url={me.avatarUrl} name={me.name} size={30} />}
    >
      <div className="menu-header">
        <div className="name">
          {me.name}
          {me.isAdmin && <span className="badge">{t('nav.admin')}</span>}
        </div>
        <div className="email">{me.email}</div>
      </div>
      <Link role="menuitem" className="menu-item" to="/settings">
        <Settings size={16} />
        {t('nav.settings')}
      </Link>
      {billing && (
        <Link role="menuitem" className="menu-item" to="/settings/billing">
          <CreditCard size={16} />
          구독·결제
        </Link>
      )}
      <Link role="menuitem" className="menu-item" to="/settings/ai">
        <Bot size={16} />
        AI 연결(MCP)
      </Link>
      <Link role="menuitem" className="menu-item" to={`/u/${me.publicId}`}>
        <UserRound size={16} />
        {t('nav.publicProfile')}
      </Link>
      {me.isAdmin && (
        <Link role="menuitem" className="menu-item" to="/admin">
          <Shield size={16} />
          관리자
        </Link>
      )}
      <div className="menu-sep" />
      {/* 골라도 메뉴를 닫지 않아 바뀐 모습을 바로 비교할 수 있다 */}
      <div
        role="group"
        aria-label={t('theme.label')}
        className="menu-theme"
        onClick={(e) => e.stopPropagation()}
      >
        <span>{t('theme.label')}</span>
        {THEME_PREFS.map((p) => {
          const Icon = THEME_ICON[p];
          return (
            <button
              key={p}
              type="button"
              role="menuitemradio"
              aria-checked={pref === p}
              aria-label={t(`theme.${p}`)}
              title={t(`theme.${p}`)}
              onClick={() => setPref(p)}
            >
              <Icon size={16} />
            </button>
          );
        })}
      </div>
      <button
        type="button"
        role="menuitem"
        className="menu-item"
        onClick={() => void logout().then(() => navigate('/login'))}
      >
        <LogOut size={16} />
        {t('nav.logout')}
      </button>
    </Menu>
  );
}
