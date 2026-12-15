import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { confirmCheckout, type ConfirmResult } from '../billing';
import { Page } from '../components/Layout';

const DONE: Record<ConfirmResult, string> = {
  active: '구독을 시작했습니다.',
  pending:
    '결제 결과를 확인하고 있습니다. 몇 분 안에 알림으로 알려 드립니다. 다시 결제하지 마세요.',
  card: '카드를 바꿨습니다.',
  'card-late': '카드는 바꿨지만 밀린 결제가 되지 않았습니다. 다른 카드로 다시 시도해 주세요.',
};

/** 카드 등록을 마치고(또는 그만두고) 돌아오는 곳. 여기서 결제가 확정된다 */
export function BillingReturnPage() {
  const { id = '' } = useParams();
  const [result, setResult] = useState<ConfirmResult | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    confirmCheckout(id, Object.fromEntries(new URLSearchParams(location.search)))
      .then(setResult)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, [id]);

  return (
    <Page narrow>
      <div className="page-head">
        <h1>결제</h1>
      </div>
      <div className="stack">
        {error ? (
          <p className="alert alert-error" role="alert">
            {error}
          </p>
        ) : result ? (
          <p
            className={`alert ${result === 'card-late' ? 'alert-warning' : 'alert-success'}`}
            role="status"
          >
            {DONE[result]}
          </p>
        ) : (
          <p className="hint">결제하고 있습니다. 이 화면을 닫지 마세요…</p>
        )}
        {(error || result) && (
          <p>
            <Link to="/settings/billing">구독·결제로 가기</Link>
          </p>
        )}
      </div>
    </Page>
  );
}
