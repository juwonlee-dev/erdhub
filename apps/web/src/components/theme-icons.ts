import { Monitor, Moon, Sun } from 'lucide-react';
import type { ThemePref } from '../theme';

export const THEME_ICON: Record<ThemePref, typeof Sun> = {
  system: Monitor,
  light: Sun,
  dark: Moon,
};
