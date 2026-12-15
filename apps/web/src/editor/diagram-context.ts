import { createContext, use } from 'react';
import type { Diagram } from '../diagrams';
import { useSnapshot } from './context';

/** 서버 ERD 정보(로컬 문서면 null) */
export interface DiagramState {
  diagram: Diagram;
  setDiagram(d: Diagram): void;
}

export const DiagramContext = createContext<DiagramState | null>(null);

export const useDiagram = () => use(DiagramContext);

const EDIT_ROLES = new Set(['EDITOR', 'OWNER']);

/** 편집할 수 없는 이유(편집 가능하면 null) */
export function useReadOnly(): 'role' | 'locked' | null {
  const d = useDiagram();
  const { meta, net } = useSnapshot();
  if ((d && !EDIT_ROLES.has(d.diagram.role)) || net.readOnly || net.denied) return 'role';
  if (meta.locked) return 'locked';
  return null;
}
