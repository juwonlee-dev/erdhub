import {
  checkText,
  DomainError,
  observeText,
  textDiff,
  typeText,
  type TextTarget,
} from '@erdhub/domain';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useSession } from './context';
import { useUi } from './ui';

/**
 * 입력하는 글자를 바로 문서(Y.Text)에 쓰는 편집칸(§2.3 셀 편집: 상대 화면에 글자가 실시간으로 보이고,
 * 같은 칸을 동시에 입력해도 둘 다 남는다). 다른 사람이 같은 칸을 고치면 입력칸에 합치고 커서를 보정한다.
 * 편집 한 번이 Undo 한 단계이고, Esc는 내가 입력한 것만 되돌린다.
 */
export function useLiveText<E extends HTMLInputElement | HTMLTextAreaElement>(
  target: TextTarget,
  docValue: string,
) {
  const session = useSession();
  const ref = useRef<E>(null);
  const [value, setValue] = useState(docValue);
  const typed = useRef(false);
  const caret = useRef<number | null>(null);
  const key = JSON.stringify(target);

  // 다른 사람이 같은 칸을 고침 → 입력칸에 합치고 커서 위치를 보정
  useEffect(() => {
    const t = JSON.parse(key) as TextTarget;
    try {
      return observeText(session.doc, t, (next, local) => {
        if (local) return;
        const el = ref.current;
        if (el && el.selectionStart !== null) {
          const pos = el.selectionStart;
          const d = textDiff(el.value, next);
          caret.current = pos >= d.index + d.remove ? pos + d.insert.length - d.remove : pos;
        }
        setValue(next);
      });
    } catch (e) {
      if (e instanceof DomainError) return; // 그새 지워진 항목
      throw e;
    }
  }, [session, key]);

  useLayoutEffect(() => {
    const el = ref.current;
    if (el && caret.current !== null && document.activeElement === el) {
      el.setSelectionRange(caret.current, caret.current);
    }
    caret.current = null;
  });

  useEffect(() => {
    session.beginTyping();
    return () => session.endTyping();
  }, [session]);

  const change = (v: string) => {
    setValue(v);
    typed.current = true;
    try {
      typeText(session.doc, target, v);
    } catch (e) {
      // 그새 다른 사람이 지운 항목
      if (!(e instanceof DomainError)) throw e;
    }
  };

  /** 내 입력 되돌리기(다른 사람이 입력한 글자는 남는다) */
  const revert = () => {
    session.endTyping();
    if (typed.current) session.undo.undo();
    typed.current = false;
  };

  /** 입력 마침. 물리명 중복 등 문제가 있으면 알리고 false(편집 계속) */
  const finish = (): boolean => {
    if (target.kind !== 'memo' && target.field === 'pName' && !value.trim()) {
      revert(); // 비우면 원래 이름으로
      return true;
    }
    try {
      checkText(session.doc, target, value);
    } catch (e) {
      if (!(e instanceof DomainError)) throw e;
      useUi.getState().toast(e.message, { tone: 'error' });
      return false;
    }
    session.endTyping();
    return true;
  };

  return { ref, value, change, finish, revert };
}
