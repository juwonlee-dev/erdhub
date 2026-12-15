import { useSyncExternalStore } from 'react';

/** CSS 미디어 쿼리와 같은 조건(창 크기가 바뀌면 다시 그린다) */
export function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (fn) => {
      const mq = matchMedia(query);
      mq.addEventListener('change', fn);
      return () => mq.removeEventListener('change', fn);
    },
    () => matchMedia(query).matches,
  );
}
