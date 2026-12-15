import { createContext, use } from 'react';
import type { ThemePref } from './theme';

export const ThemeContext = createContext<{ pref: ThemePref; setPref(p: ThemePref): void } | null>(
  null,
);

export function useThemePref() {
  const ctx = use(ThemeContext);
  if (!ctx) throw new Error('ThemeContext 밖에서 useThemePref를 호출했습니다.');
  return ctx;
}
