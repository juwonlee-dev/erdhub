import { useEffect, useRef, useState } from 'react';
import { PLAN_LIMIT_EVENT, type LimitHit } from '../api';
import { LIMIT_ROWS, PLAN_LABEL, getPlans, nextPlan, won, type PlanInfo } from '../billing';

/**
 * 요금제 한도에 걸렸을 때의 안내 창. 무엇이 막혔고 어느 요금제에서 풀리는지 알려 준다.
 * 링크는 새 탭으로 열어 하던 일을 잃지 않게 한다
 */
export function UpgradeDialog() {
  const ref = useRef<HTMLDialogElement>(null);
  const [hit, setHit] = useState<LimitHit | null>(null);
  const [info, setInfo] = useState<PlanInfo | null>(null);

  useEffect(() => {
    const onHit = (e: Event) => {
      setHit((e as CustomEvent<LimitHit>).detail);
      if (!ref.current?.open) ref.current?.showModal();
      // 불러오지 못하면 막힌 이유만 보여 준다
      getPlans().then(setInfo, () => {});
    };
    window.addEventListener(PLAN_LIMIT_EVENT, onHit);
    return () => window.removeEventListener(PLAN_LIMIT_EVENT, onHit);
  }, []);

  const to = hit && info ? nextPlan(info, hit.plan, hit.limit) : null;
  const row = LIMIT_ROWS.find(([, key]) => key === hit?.limit);
  const value = to && row ? row[2](info!.limits[to]) : '';
  return (
    <dialog
      ref={ref}
      className="dialog"
      aria-labelledby="upgrade-title"
      onClose={() => setHit(null)}
    >
      <div className="dialog-body">
        <h2 id="upgrade-title">요금제 한도</h2>
        <p>{hit?.message}</p>
        {to && row && (
          <p>
            <strong>{PLAN_LABEL[to]}</strong> 요금제 · {row[0]}:{' '}
            {typeof value === 'boolean' ? '가능' : value}
            {info!.open && ` · ${to === 'TEAM' ? '한 사람에 ' : ''}매달 ${won(info!.prices[to])}`}
          </p>
        )}
        {hit && !hit.mine && (
          <p>소유자의 요금제에 따른 한도입니다. 소유자가 요금제를 올리면 풀립니다.</p>
        )}
      </div>
      <div className="dialog-foot">
        <button type="button" className="btn" onClick={() => ref.current?.close()}>
          닫기
        </button>
        {info?.open && (
          <a className="btn" href="/pricing" target="_blank" rel="noreferrer">
            요금제 비교
          </a>
        )}
        {info?.open && to && hit?.mine && (
          <a className="btn btn-primary" href="/settings/billing" target="_blank" rel="noreferrer">
            {PLAN_LABEL[to]} 구독하기
          </a>
        )}
      </div>
    </dialog>
  );
}
