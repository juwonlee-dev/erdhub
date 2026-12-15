import { createContext, use } from 'react';
import type { Me } from './api';

export interface AuthState {
  /** undefined: 확인 중, null: 로그인 안 함 */
  me: Me | null | undefined;
  setMe(me: Me | null): void;
  /** 결제를 열었는지(요금제·구독 메뉴를 보일지) */
  billing: boolean;
  logout(): Promise<void>;
}

export const AuthContext = createContext<AuthState | null>(null);

export function useAuth(): AuthState {
  const ctx = use(AuthContext);
  if (!ctx) throw new Error('AuthProvider 밖에서 useAuth를 호출했습니다.');
  return ctx;
}
