import { Bot, Check, CircleAlert, Copy, KeyRound, Plug, Unplug } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import {
  PAT_DAYS,
  TOKEN_PLACEHOLDER,
  clientGuides,
  createToken,
  disconnectApp,
  fetchAi,
  revokeToken,
  type AiApp,
  type AiToken,
} from '../ai-clients';
import { Page } from '../components/Layout';
import { copyText } from '../editor/files';
import { timeAgo } from '../editor/time';

type Mode = 'oauth' | 'token';

const day = (iso: string) => new Date(iso).toLocaleDateString('ko');
const used = (iso: string | null) => (iso ? timeAgo(new Date(iso).getTime()) : '쓴 적 없음');

/** AI 연결(MCP): 클라이언트별 등록 방법, 개인 토큰, 연결한 앱 */
export function AiConnectPage() {
  const url = `${location.origin}/mcp`;
  // OAuth는 HTTPS(또는 이 컴퓨터)에서만 쓸 수 있는 클라이언트가 많다
  const insecure =
    location.protocol === 'http:' && !['localhost', '127.0.0.1'].includes(location.hostname);
  const [mode, setMode] = useState<Mode>(insecure ? 'token' : 'oauth');
  const [client, setClient] = useState('claude-code');
  const [tokens, setTokens] = useState<AiToken[]>([]);
  const [apps, setApps] = useState<AiApp[]>([]);
  const [error, setError] = useState('');
  /** 방금 만든 토큰(이 화면에서만 한 번 보인다) */
  const [fresh, setFresh] = useState<{ name: string; token: string } | null>(null);

  const reload = () =>
    fetchAi().then(
      (r) => {
        setTokens(r.tokens);
        setApps(r.apps);
      },
      (e: Error) => setError(e.message),
    );
  useEffect(() => {
    void reload();
  }, []);

  const guides = clientGuides(
    url,
    mode === 'oauth' ? { oauth: true } : { token: fresh?.token ?? TOKEN_PLACEHOLDER },
    navigator.userAgent.includes('Windows'),
  );
  /** 토큰이 없어 명령어가 완성되지 않음 — 그대로 붙이면 등록만 되고 연결이 안 되니 복사를 막는다 */
  const incomplete = mode === 'token' && !fresh;
  const guide = guides.find((g) => g.id === client) ?? guides[0]!;

  return (
    <Page narrow>
      <div className="page-head">
        <div>
          <h1>AI 연결</h1>
          <p>Claude Code·Codex·Cursor 같은 AI 도구가 내 ERD를 읽고 고칠 수 있게 연결합니다(MCP).</p>
        </div>
      </div>
      {error && (
        <p className="alert alert-error" role="alert">
          <CircleAlert size={16} />
          {error}
        </p>
      )}

      <div className="stack ai-connect">
        <section className="card">
          <div className="card-head">
            <h2>MCP 서버 주소</h2>
            <p>
              AI는 내 계정과 같은 권한으로 움직입니다. 편집 권한이 있는 ERD만 고칠 수 있고, 고친
              내용은 ERD를 열어 둔 사람에게 바로 보이며 히스토리에 “이름 (AI)”로 남습니다.
            </p>
          </div>
          <div className="card-body">
            <CodeBlock code={url} label="MCP 서버 주소" />
          </div>
        </section>

        <section className="card">
          <div className="card-head">
            <h2>연결 방법</h2>
            <p>쓰는 AI 도구를 고르면 등록 명령어·설정이 이 주소로 채워집니다.</p>
          </div>
          <div className="card-body">
            <div className="segmented" role="radiogroup" aria-label="인증 방식">
              <label>
                <input
                  type="radio"
                  name="ai-mode"
                  checked={mode === 'oauth'}
                  onChange={() => setMode('oauth')}
                />
                <Plug size={15} />
                로그인으로 연결
              </label>
              <label>
                <input
                  type="radio"
                  name="ai-mode"
                  checked={mode === 'token'}
                  onChange={() => setMode('token')}
                />
                <KeyRound size={15} />
                개인 토큰
              </label>
            </div>
            <p className="hint">
              {mode === 'oauth'
                ? 'AI 도구가 처음 연결할 때 이 사이트의 허락 화면이 열립니다. 토큰을 따로 관리할 필요가 없습니다.'
                : '아래 “개인 토큰”에서 토큰을 만들면 명령어에 자동으로 채워집니다. 토큰은 비밀번호처럼 다루세요.'}
            </p>
            {mode === 'oauth' && insecure && (
              <p className="alert alert-warning" role="note">
                <CircleAlert size={16} />
                지금 주소는 HTTPS가 아니어서 로그인 연결을 거부하는 AI 도구가 많습니다. 개인 토큰을
                쓰거나 HTTPS 주소로 접속하세요.
              </p>
            )}

            {incomplete && (
              <div className="alert alert-warning" role="note">
                <CircleAlert size={16} />
                <div className="grow">
                  토큰을 만들어야 명령어를 복사할 수 있습니다. 전에 만든 토큰은 다시 볼 수 없으니,
                  적어 두지 않았다면 새로 만드세요.
                </div>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => document.getElementById('token-name')?.focus()}
                >
                  토큰 만들기로 이동
                </button>
              </div>
            )}

            <div className="segmented wrap" role="radiogroup" aria-label="AI 도구">
              {guides.map((g) => (
                <label key={g.id}>
                  <input
                    type="radio"
                    name="ai-client"
                    checked={guide.id === g.id}
                    onChange={() => setClient(g.id)}
                  />
                  {g.label}
                </label>
              ))}
            </div>
            <div className="field">
              <span className="label">{guide.where}</span>
              <CodeBlock code={guide.code} label={`${guide.label} 설정`} disabled={incomplete} />
              {guide.after && <span className="hint">{guide.after}</span>}
            </div>
          </div>
        </section>

        <TokenCard
          tokens={tokens}
          fresh={fresh}
          onCreated={(t) => {
            setFresh(t);
            setMode('token');
            void reload();
          }}
          onRevoked={() => void reload()}
          onError={setError}
        />

        <section className="card">
          <div className="card-head">
            <h2>연결된 앱</h2>
            <p>
              로그인으로 연결을 허락한 AI 도구입니다. 연결을 끊으면 다시 허락할 때까지 쓸 수
              없습니다.
            </p>
          </div>
          <div className="card-body">
            {apps.length === 0 ? (
              <p className="hint">연결된 앱이 없습니다.</p>
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>앱</th>
                      <th>연결한 날</th>
                      <th>마지막 사용</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {apps.map((a) => (
                      <tr key={a.clientId}>
                        <td>
                          <Bot size={15} className="inline-icon" /> {a.name}
                        </td>
                        <td>{day(a.connectedAt)}</td>
                        <td>{used(a.lastUsedAt)}</td>
                        <td className="num">
                          <button
                            type="button"
                            className="btn btn-sm btn-danger-outline"
                            onClick={() =>
                              confirm(`${a.name}의 연결을 끊을까요?`) &&
                              void disconnectApp(a.clientId).then(reload, (e: Error) =>
                                setError(e.message),
                              )
                            }
                          >
                            <Unplug size={14} />
                            연결 끊기
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>
      </div>
    </Page>
  );
}

function TokenCard({
  tokens,
  fresh,
  onCreated,
  onRevoked,
  onError,
}: {
  tokens: AiToken[];
  fresh: { name: string; token: string } | null;
  onCreated: (t: { name: string; token: string }) => void;
  onRevoked: () => void;
  onError: (message: string) => void;
}) {
  const [name, setName] = useState('');
  const [days, setDays] = useState<number | null>(30);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await createToken(name.trim(), days);
      onCreated({ name: r.item.name, token: r.token });
      setName('');
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card">
      <div className="card-head">
        <h2>개인 토큰</h2>
        <p>
          로그인 연결을 지원하지 않는 도구나 HTTPS가 아닌 주소에서 씁니다. 만료일이 지나면 자동으로
          막힙니다.
        </p>
      </div>
      <div className="card-body">
        <form className="token-form" onSubmit={(e) => void submit(e)}>
          <input
            id="token-name"
            className="input"
            aria-label="토큰 이름"
            placeholder="토큰 이름(예: 회사 노트북 Claude Code)"
            value={name}
            maxLength={50}
            onChange={(e) => setName(e.target.value)}
          />
          <select
            className="input"
            aria-label="유효 기간"
            value={days ?? 'none'}
            onChange={(e) => setDays(e.target.value === 'none' ? null : Number(e.target.value))}
          >
            {PAT_DAYS.map((d) => (
              <option key={d} value={d}>
                {d}일
              </option>
            ))}
            <option value="none">무제한</option>
          </select>
          <button className="btn btn-primary" disabled={!name.trim() || busy}>
            <KeyRound size={15} />
            토큰 만들기
          </button>
        </form>
        {days === null && (
          <p className="hint">
            무제한 토큰은 폐기할 때까지 계속 쓸 수 있습니다. 새어 나가면 바로 폐기하세요.
          </p>
        )}

        {fresh && (
          <div className="alert alert-success" role="status">
            <div className="grow">
              <strong>[{fresh.name}] 토큰을 만들었습니다.</strong> 이 화면을 떠나면 다시 볼 수
              없으니 지금 복사해 두세요. 위의 연결 방법에도 채워 두었습니다.
              <CodeBlock code={fresh.token} label="새 토큰" />
            </div>
          </div>
        )}

        {tokens.length > 0 && (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>이름</th>
                  <th>만든 날</th>
                  <th>만료</th>
                  <th>마지막 사용</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {tokens.map((t) => (
                  <tr key={t.id}>
                    <td>{t.name}</td>
                    <td>{day(t.createdAt)}</td>
                    <td>{t.expiresAt ? day(t.expiresAt) : '무제한'}</td>
                    <td>{used(t.lastUsedAt)}</td>
                    <td className="num">
                      <button
                        type="button"
                        className="btn btn-sm btn-danger-outline"
                        onClick={() =>
                          confirm(
                            `[${t.name}] 토큰을 폐기할까요? 이 토큰을 쓰는 도구는 바로 막힙니다.`,
                          ) &&
                          void revokeToken(t.id).then(onRevoked, (e: Error) => onError(e.message))
                        }
                      >
                        폐기
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}

/** 복사 버튼이 달린 코드 */
function CodeBlock({ code, label, disabled }: { code: string; label: string; disabled?: boolean }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="code-block">
      <pre>
        <code>{code}</code>
      </pre>
      <button
        type="button"
        className="btn btn-sm"
        disabled={disabled}
        aria-label={`${label} 복사`}
        onClick={() =>
          void copyText(code).then((ok) => {
            setCopied(ok);
            if (ok) setTimeout(() => setCopied(false), 1500);
          })
        }
      >
        {copied ? <Check size={14} /> : <Copy size={14} />}
        {copied ? '복사됨' : '복사'}
      </button>
    </div>
  );
}
