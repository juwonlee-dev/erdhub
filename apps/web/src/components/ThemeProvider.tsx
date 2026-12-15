import type { ReactNode } from 'react';
import { useTheme } from '../theme';
import { ThemeContext } from '../theme-context';

export function ThemeProvider({ children }: { children: ReactNode }) {
  return <ThemeContext value={useTheme()}>{children}</ThemeContext>;
}
