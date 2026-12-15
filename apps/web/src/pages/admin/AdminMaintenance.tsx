import { useEffect, useState, type FormEvent } from 'react';
import { api, MAINTENANCE_EVENT } from '../../api';
import { setMaintenance } from '../../admin';

/** 점검 모드: 켜면 관리자 말고는 점검 안내만 보이고 열린 편집 화면도 끊긴다 */
export function AdminMaintenance() {
  const [state, setState] = useState<{ on: boolean; message: string } | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<{ maintenance: { on: boolean; message: string } }>('/api/settings')
      .then(({ maintenance }) => {
        setState(maintenance);
        setMessage(maintenance.message);
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, []);

  const save = async (on: boolean) => {
    // 점검 중에 문구만 고칠 때는 묻지 않는다
    if (
      on &&
      !state?.on &&
      !confirm('점검을 시작할까요? 관리자가 아닌 사용자는 모두 접속이 끊깁니다.')
    )
      return;
    setBusy(true);
    setError('');
    try {
      const r = await setMaintenance(on, message);
      setState(r.maintenance);
      // 상단 점검 안내(관리자용 띠)를 바로 갱신
      window.dispatchEvent(new CustomEvent(MAINTENANCE_EVENT));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void save(state?.on ?? false);
  };

  if (!state)
    return error ? (
      <p className="alert alert-error">{error}</p>
    ) : (
      <p className="hint">불러오는 중…</p>
    );
  return (
    <div className="stack">
      <h1>점검 모드</h1>
      <section className="card">
        <form className="card-body stack" onSubmit={submit}>
          <p>
            지금 상태:{' '}
            <span className={`badge ${state.on ? 'danger' : 'plain'}`}>
              {state.on ? '점검 중' : '정상 운영'}
            </span>
          </p>
          <label className="field">
            <span className="label">안내 문구 (비우면 기본 문구)</span>
            <textarea
              className="input"
              rows={3}
              maxLength={500}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="서비스 점검 중입니다. 잠시 뒤에 다시 접속해 주세요."
            />
          </label>
          {error && <p className="alert alert-error">{error}</p>}
          <div className="action-row">
            {state.on ? (
              <>
                <button type="submit" className="btn" disabled={busy}>
                  문구 저장
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={busy}
                  onClick={() => void save(false)}
                >
                  점검 끝내기
                </button>
              </>
            ) : (
              <button
                type="button"
                className="btn btn-danger"
                disabled={busy}
                onClick={() => void save(true)}
              >
                점검 시작
              </button>
            )}
          </div>
        </form>
      </section>
    </div>
  );
}
