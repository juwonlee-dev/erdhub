import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Camera,
  History,
  LayoutDashboard,
  ListTree,
  Shapes,
  type LucideIcon,
} from 'lucide-react';
import { EMPTY_SELECTION, useUi, type Panel } from './ui';

/** 도구 메뉴·명령 팔레트로 여는 패널(server: 서버에 저장된 ERD에서만) */
export const PANELS: { key: Panel; label: string; icon: LucideIcon; server?: boolean }[] = [
  { key: 'export', label: '내보내기', icon: ArrowUpFromLine },
  { key: 'import', label: '가져오기', icon: ArrowDownToLine },
  { key: 'domains', label: '도메인', icon: Shapes },
  { key: 'entities', label: '엔티티 목록', icon: ListTree },
  { key: 'layout', label: '자동 정렬', icon: LayoutDashboard },
  { key: 'history', label: '히스토리', icon: History },
  { key: 'snapshots', label: '스냅샷', icon: Camera, server: true },
];

/** 패널을 열거나(열려 있으면 닫는다). 서버 ERD 편집자의 히스토리는 버전 기록 화면으로 */
export function togglePanel(key: Panel, versions: boolean): void {
  const { panel, set } = useUi.getState();
  if (key === 'history' && versions) {
    set({
      versions: true,
      panel: null,
      editing: null,
      selectedColumn: null,
      selection: EMPTY_SELECTION,
    });
    return;
  }
  set({ panel: panel === key ? null : key });
}
