import { useEffect, type RefObject } from 'react';

/**
 * 새로 그린 노드 안의 입력칸에 포커스. React Flow는 크기를 재기 전까지 노드를 숨겨 두어
 * autoFocus가 듣지 않으므로 다음 프레임에 맞춘다.
 */
export function useFocusSoon(
  ref: RefObject<HTMLInputElement | HTMLTextAreaElement | HTMLButtonElement | null>,
  select = true,
) {
  useEffect(() => {
    let id = requestAnimationFrame(() => {
      id = requestAnimationFrame(() => {
        const el = ref.current;
        // 이미 autoFocus로 잡혔으면(보이는 노드) 입력 중인 글자를 건드리지 않는다
        if (!el || document.activeElement === el) return;
        el.focus({ preventScroll: true });
        if (select && 'select' in el) el.select();
      });
    });
    return () => cancelAnimationFrame(id);
  }, [ref, select]);
}
