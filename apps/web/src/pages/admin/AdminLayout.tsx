import { Banknote, CreditCard, Flag, LayoutDashboard, Users, Wrench } from 'lucide-react';
import { NavLink, Outlet } from 'react-router';
import { useAuth } from '../../auth-context';
import { NotFoundPage } from '../NotFoundPage';

const NAV = [
  { to: '/admin', label: '개요', icon: LayoutDashboard, end: true },
  { to: '/admin/users', label: '사용자', icon: Users, end: false },
  { to: '/admin/reports', label: '신고', icon: Flag, end: false },
  { to: '/admin/plans', label: '요금제', icon: CreditCard, end: false },
  { to: '/admin/sales', label: '매출', icon: Banknote, end: false },
  { to: '/admin/maintenance', label: '점검 모드', icon: Wrench, end: false },
];

/** 관리자 화면 틀. 관리자가 아니면 없는 페이지처럼 보인다 */
export function AdminLayout() {
  const { me } = useAuth();
  if (!me?.isAdmin) return <NotFoundPage />;
  return (
    <main className="main admin">
      <nav className="admin-nav" aria-label="관리자 메뉴">
        {NAV.map((n) => (
          <NavLink key={n.to} to={n.to} end={n.end} className="admin-nav-item">
            <n.icon size={16} />
            {n.label}
          </NavLink>
        ))}
      </nav>
      <div className="admin-body">
        <Outlet />
      </div>
    </main>
  );
}
