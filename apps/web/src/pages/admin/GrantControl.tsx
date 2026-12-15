import { useState } from 'react';
import { GRANT_PERIODS, grantPlan, revokeGrant, type Grant } from '../../admin';

const until = (g: Grant) =>
  g.expiresAt === null
    ? '무기한'
    : `${new Date(g.expiresAt).toLocaleDateString('ko')}까지${g.expired ? ' (끝남)' : ''}`;

/** 부여한 요금제 표시와 부여·거두기. 사람에게는 Pro, 팀에는 Team */
export function GrantControl({
  target,
  id,
  name,
  grant,
  busy,
  run,
}: {
  target: 'user' | 'team';
  id: string;
  name: string;
  grant: Grant | null;
  busy: boolean;
  run(fn: () => Promise<unknown>): Promise<void>;
}) {
  const [period, setPeriod] = useState('12');
  const [note, setNote] = useState('');
  const plan = target === 'user' ? 'Pro' : 'Team';
  return (
    <div className="grant">
      <p>
        {grant ? (
          <>
            <span className={`badge ${grant.expired ? 'plain' : ''}`}>{plan} 부여</span>{' '}
            {until(grant)}
            {grant.note && <span className="muted"> · {grant.note}</span>}
          </>
        ) : (
          <span className="muted">부여한 {plan}가 없습니다.</span>
        )}
      </p>
      <form
        className="action-row"
        onSubmit={(e) => {
          e.preventDefault();
          void run(() => grantPlan({ target, id, months: period ? Number(period) : null, note }));
        }}
      >
        <select
          className="input"
          aria-label={`${name} ${plan} 기간`}
          value={period}
          onChange={(e) => setPeriod(e.target.value)}
        >
          {GRANT_PERIODS.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <input
          className="input"
          aria-label={`${name} ${plan} 메모`}
          placeholder="메모(선택)"
          maxLength={200}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
        <button type="submit" className="btn" disabled={busy}>
          {grant ? '지금부터 다시 부여' : `${plan} 부여`}
        </button>
        {grant && (
          <button
            type="button"
            className="btn btn-danger-outline"
            disabled={busy}
            onClick={() =>
              confirm(`${name}에게 부여한 ${plan}를 거둘까요? 바로 적용됩니다.`) &&
              void run(() => revokeGrant(grant.id))
            }
          >
            거두기
          </button>
        )}
      </form>
    </div>
  );
}
