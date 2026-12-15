import { create } from 'zustand';
import { listPeople, listThreads, type Person, type Thread } from './discussion';

interface CommentsState {
  diagramId: string | null;
  threads: Thread[];
  people: Person[];
  loaded: boolean;
  error: string;
  load(diagramId: string): Promise<void>;
  reset(): void;
}

/** 열린 ERD의 댓글 스레드·멘션 대상(서버 ERD에서만) */
export const useComments = create<CommentsState>((set, get) => ({
  diagramId: null,
  threads: [],
  people: [],
  loaded: false,
  error: '',
  async load(diagramId) {
    try {
      const [threads, people] = await Promise.all([listThreads(diagramId), listPeople(diagramId)]);
      // 그새 다른 ERD로 옮겼으면 버린다
      if (get().diagramId !== null && get().diagramId !== diagramId) return;
      set({ diagramId, threads, people, loaded: true, error: '' });
    } catch (e) {
      set({ diagramId, error: e instanceof Error ? e.message : String(e), loaded: true });
    }
  },
  reset: () => set({ diagramId: null, threads: [], people: [], loaded: false, error: '' }),
}));

/** 노드에 붙는 열린 댓글 수: 엔티티는 컬럼 댓글까지 */
export function useOpenThreadCount(kind: 'entity' | 'memo', id: string): number {
  return useComments(
    (s) =>
      s.threads.filter(
        (t) =>
          !t.resolved &&
          (kind === 'entity'
            ? (t.targetType === 'entity' && t.targetId === id) ||
              (t.targetType === 'column' && t.targetId.startsWith(`${id}:`))
            : t.targetType === 'memo' && t.targetId === id),
      ).length,
  );
}
