import { useCallback, useEffect, useState } from 'react';

export type ThemePref = 'system' | 'light' | 'dark';
export const THEME_PREFS: ThemePref[] = ['system', 'light', 'dark'];

/** index.html의 인라인 스크립트도 같은 키를 읽는다(첫 화면 깜빡임 방지) */
const KEY = 'erdhub-theme';
const media = () => window.matchMedia('(prefers-color-scheme: dark)');

export function readThemePref(): ThemePref {
  const v = localStorage.getItem(KEY);
  return v === 'light' || v === 'dark' ? v : 'system';
}

function apply(pref: ThemePref) {
  const dark = pref === 'dark' || (pref === 'system' && media().matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
}

export function useTheme() {
  const [pref, setPrefState] = useState<ThemePref>(readThemePref);

  useEffect(() => {
    apply(pref);
    if (pref !== 'system') return;
    const m = media();
    const onChange = () => apply('system');
    m.addEventListener('change', onChange);
    return () => m.removeEventListener('change', onChange);
  }, [pref]);

  const setPref = useCallback((p: ThemePref) => {
    if (p === 'system') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, p);
    setPrefState(p);
  }, []);

  return { pref, setPref };
}
