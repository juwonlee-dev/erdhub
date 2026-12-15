import { useEffect, useRef } from 'react';
import { useUi } from './ui';

const GROUPS: [string, [string, string][]][] = [
  [
    '도구',
    [
      ['V / S', '선택'],
      ['H, Space 누른 채 드래그', '화면 이동'],
      ['N', '엔티티 추가(클릭한 자리에)'],
      ['T', '엔티티 바로 추가(마우스 자리나 화면 가운데)'],
      ['M', '메모 추가'],
      ['1 ~ 7', '관계 추가(카디널리티)'],
      ['Esc', '선택 해제·도구 취소'],
    ],
  ],
  [
    '편집',
    [
      ['Enter / F2', '선택한 엔티티(컬럼) 편집'],
      ['Enter · Tab', '저장하고 다음 셀 (마지막이면 새 컬럼)'],
      ['Shift+Tab · ↑ ↓ ← →', '셀 이동'],
      ['Alt+↑ ↓', '선택한 컬럼 순서 변경'],
      ['Delete', '선택 삭제(컬럼을 골랐으면 컬럼만)'],
      ['Ctrl+C / X / V', '복사 / 잘라내기 / 붙여넣기'],
      ['Ctrl+D', '복제'],
      ['Ctrl+A', '모두 선택'],
      ['Ctrl+Z / Ctrl+Shift+Z', '실행 취소 / 다시 실행'],
      ['방향키 (Shift)', '선택 항목 10px(50px) 이동'],
    ],
  ],
  [
    '보기',
    [
      ['Ctrl+K', '명령·테이블 찾기'],
      ['Ctrl+F', '테이블·컬럼 찾기'],
      ['Q / W / E', '논리+물리 / 논리 / 물리'],
      ['Ctrl+휠, Ctrl +/-', '확대·축소'],
      ['Shift+1', '화면에 맞추기'],
      ['Shift+0', '100%'],
      ['Shift+드래그, Ctrl+클릭', '여러 개 선택'],
    ],
  ],
];

export function HelpDialog() {
  const open = useUi((s) => s.showHelp);
  const set = useUi((s) => s.set);
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (open && !ref.current?.open) ref.current?.showModal();
    if (!open && ref.current?.open) ref.current.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      className="dialog help-dialog"
      onClose={() => set({ showHelp: false })}
      aria-labelledby="help-title"
    >
      <div className="dialog-body">
        <h2 id="help-title">단축키</h2>
        <div className="help-grid">
          {GROUPS.map(([title, rows]) => (
            <section key={title}>
              <h3>{title}</h3>
              <dl>
                {rows.map(([k, v]) => (
                  <div key={k}>
                    <dt>
                      <kbd>{k}</kbd>
                    </dt>
                    <dd>{v}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </div>
      <div className="dialog-foot">
        <button type="button" className="btn" onClick={() => set({ showHelp: false })}>
          닫기
        </button>
      </div>
    </dialog>
  );
}
