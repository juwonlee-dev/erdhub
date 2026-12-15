import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router';
import { api, type Me } from './api';
import { clearLocalData, flushPendingDiagrams, isOffline } from './diagrams';
import { AuthContext, useAuth } from './auth-context';

const ME_KEY = 'erdhub-me';

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const [billing, setBilling] = useState(false);

  useEffect(() => {
    api<{ user: Me | null; billing: boolean }>('/api/me')
      .then((r) => {
        setMe(r.user);
        setBilling(r.billing);
        // 오프라인에서도 내 ERD를 열 수 있게 마지막 로그인 정보를 남긴다
        if (r.user) localStorage.setItem(ME_KEY, JSON.stringify(r.user));
        else localStorage.removeItem(ME_KEY);
      })
      .catch((e: unknown) => {
        const cached = isOffline(e) ? localStorage.getItem(ME_KEY) : null;
        setMe(cached ? (JSON.parse(cached) as Me) : null);
      });
  }, []);

  // 오프라인에서 만든 ERD는 연결되면 서버에 만든다
  useEffect(() => {
    if (!me) return;
    void flushPendingDiagrams();
    const onOnline = () => void flushPendingDiagrams();
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [me]);

  const logout = useCallback(async () => {
    await api('/api/auth/logout', { method: 'POST' });
    await clearLocalData();
    setMe(null);
  }, []);

  const value = useMemo(() => ({ me, setMe, billing, logout }), [me, billing, logout]);
  return <AuthContext value={value}>{children}</AuthContext>;
}

/**
 * 로그인이 필요한 페이지: 로그인 후 원래 주소로 돌아오도록 returnTo를 붙여 보낸다.
 * guest를 주면 로그인 화면으로 보내지 않고 그 화면을 보여 준다(첫 화면의 서비스 소개)
 */
export function RequireAuth({ children, guest }: { children: ReactNode; guest?: ReactNode }) {
  const { me } = useAuth();
  const location = useLocation();
  if (me === undefined) return null;
  if (me === null) {
    if (guest) return guest;
    const returnTo = location.pathname + location.search;
    return <Navigate to={`/login?returnTo=${encodeURIComponent(returnTo)}`} replace />;
  }
  return children;
}
