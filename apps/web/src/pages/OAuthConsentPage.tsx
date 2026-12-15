import { Bot, CircleAlert } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth-context';
import { Page } from '../components/Layout';

/** AI 도구(MCP 클라이언트)가 내 계정을 쓰도록 허락하는 화면. 쿼리는 그대로 서버에 넘긴다 */
export function OAuthConsentPage() {
  const { me } = useAuth();
  const params = Object.fromEntries(new URLSearchParams(location.search));
  const [client, setClient] = useState<{ name: string; redirect: string } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<{ client: { name: string; redirect: string } }>(
      `/api/oauth/authorize${location.search}`,
    ).then(
      (r) => setClient(r.client),
      (e: Error) => setError(e.message),
    );
  }, []);

  async function answer(approve: boolean) {
    setBusy(true);
    try {
      const r = await api<{ redirect: string }>('/api/oauth/authorize', {
        method: 'POST',
        json: { ...params, approve },
      });
      // 앱(대개 이 컴퓨터의 http://127.0.0.1)으로 돌아간다
      location.href = r.redirect;
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <Page narrow>
      <section className="card consent">
        <div className="card-head">
          <h2>
            <Bot size={20} className="inline-icon" /> AI 도구 연결
          </h2>
        </div>
        <div className="card-body">
          {error ? (
            <p className="alert alert-error" role="alert">
              <CircleAlert size={16} />
              {error}
            </p>
          ) : !client ? (
            <p className="hint">불러오는 중…</p>
          ) : (
            <>
              <p>
                <strong>{client.name}</strong>이(가) <strong>{me!.name}</strong> 계정으로 ERDHub를
                쓰려고 합니다.
              </p>
              <ul className="consent-list">
                <li>내가 볼 수 있는 ERD 목록과 내용을 읽습니다.</li>
                <li>편집 권한이 있는 ERD를 만들고 고칩니다(히스토리에 “(AI)”로 남습니다).</li>
              </ul>
              <p className="hint">
                허락하면 {client.redirect}(으)로 돌아갑니다. 연결은 설정 → AI 연결에서 언제든 끊을
                수 있습니다. 내가 시작하지 않은 요청이라면 거부하세요.
              </p>
            </>
          )}
        </div>
        {client && !error && (
          <div className="card-foot">
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => void answer(false)}
            >
              거부
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={() => void answer(true)}
            >
              허락
            </button>
          </div>
        )}
      </section>
    </Page>
  );
}
