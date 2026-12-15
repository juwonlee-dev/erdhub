import { api } from './api';

/** AI 연결(MCP): 개인 토큰·연결한 앱 */
export interface AiToken {
  id: string;
  name: string;
  createdAt: string;
  /** null이면 무제한 */
  expiresAt: string | null;
  lastUsedAt: string | null;
}
export interface AiApp {
  clientId: string;
  name: string;
  connectedAt: string;
  lastUsedAt: string | null;
}

export const PAT_DAYS = [1, 7, 30, 60, 90] as const;

export const fetchAi = () => api<{ tokens: AiToken[]; apps: AiApp[] }>('/api/me/ai');
export const createToken = (name: string, days: number | null) =>
  api<{ token: string; item: AiToken }>('/api/me/ai/tokens', {
    method: 'POST',
    json: { name, days },
  });
export const revokeToken = (id: string) =>
  api<void>(`/api/me/ai/tokens/${id}`, { method: 'DELETE' });
export const disconnectApp = (clientId: string) =>
  api<void>(`/api/me/ai/apps/${encodeURIComponent(clientId)}`, { method: 'DELETE' });

/** MCP 서버에 붙일 이름(클라이언트 설정의 키) */
export const SERVER_NAME = 'erdhub';
const TOKEN_ENV = 'ERDHUB_MCP_TOKEN';
/** 토큰을 아직 만들지 않았을 때 자리 표시 */
export const TOKEN_PLACEHOLDER = '<개인 토큰>';

export interface ClientGuide {
  id: string;
  label: string;
  /** 어디에 붙여 넣는지 */
  where: string;
  /** 복사할 명령어·설정 */
  code: string;
  /** 붙여 넣은 다음 할 일 */
  after?: string;
}

const json = (v: unknown) => JSON.stringify(v, null, 2);

/**
 * 많이 쓰는 클라이언트별 등록 방법. oauth면 토큰 없이 주소만 등록하고 클라이언트에서 로그인,
 * 아니면 개인 토큰을 Authorization 헤더로 보낸다.
 */
export function clientGuides(
  url: string,
  auth: { oauth: true } | { token: string },
  windows: boolean,
): ClientGuide[] {
  const token = 'token' in auth ? auth.token : '';
  const bearer = `Bearer ${token}`;
  const headers = token ? { headers: { Authorization: bearer } } : {};
  const login = (how: string) => (token ? undefined : how);
  return [
    {
      id: 'claude-code',
      label: 'Claude Code',
      where: '터미널',
      code: token
        ? `claude mcp add --transport http ${SERVER_NAME} ${url} --header "Authorization: ${bearer}"`
        : `claude mcp add --transport http ${SERVER_NAME} ${url}`,
      after: token
        ? `이미 있다고 나오면 claude mcp remove ${SERVER_NAME}를 먼저 실행하세요. 등록한 뒤 Claude Code를 다시 시작하면 /mcp에서 연결을 확인할 수 있습니다.`
        : 'Claude Code에서 /mcp를 입력하고 erdhub를 골라 로그인하세요.',
    },
    {
      id: 'codex',
      label: 'Codex CLI',
      where: token && windows ? 'PowerShell' : '터미널',
      code: token
        ? `${
            // setx는 새로 여는 창부터, $env는 지금 창에 적용된다
            windows
              ? `setx ${TOKEN_ENV} "${token}"\n$env:${TOKEN_ENV} = "${token}"`
              : `export ${TOKEN_ENV}="${token}"`
          }\ncodex mcp add ${SERVER_NAME} --url ${url} --bearer-token-env-var ${TOKEN_ENV}`
        : `codex mcp add ${SERVER_NAME} --url ${url}\ncodex mcp login ${SERVER_NAME}`,
      ...optional(
        token
          ? windows
            ? `토큰은 ${TOKEN_ENV} 사용자 환경 변수에 저장됩니다. 이미 열려 있던 다른 터미널은 다시 열어야 합니다.`
            : `Codex를 실행하는 셸에 ${TOKEN_ENV} 환경 변수가 있어야 합니다(셸 설정 파일에 넣어 두세요).`
          : undefined,
      ),
    },
    token
      ? {
          id: 'claude-desktop',
          label: 'Claude Desktop',
          where: 'claude_desktop_config.json (설정 → 개발자 → 구성 편집)',
          code: json({
            mcpServers: {
              [SERVER_NAME]: {
                command: 'npx',
                args: ['-y', 'mcp-remote', url, '--header', 'Authorization:${AUTH}'],
                env: { AUTH: bearer },
              },
            },
          }),
          after: 'Node.js가 설치되어 있어야 합니다. 저장한 뒤 Claude Desktop을 다시 시작하세요.',
        }
      : {
          id: 'claude-desktop',
          label: 'Claude Desktop',
          where: '설정 → 커넥터 → 사용자 지정 커넥터 추가',
          code: url,
          after: '이름은 ERDHub, 주소는 위 값을 넣고 추가한 뒤 연결을 눌러 로그인하세요.',
        },
    {
      id: 'cursor',
      label: 'Cursor',
      where: '~/.cursor/mcp.json',
      code: json({ mcpServers: { [SERVER_NAME]: { url, ...headers } } }),
      ...optional(login('Cursor 설정 → MCP에서 erdhub의 로그인 버튼을 누르세요.')),
    },
    {
      id: 'vscode',
      label: 'VS Code',
      where: '.vscode/mcp.json (작업 공간) 또는 사용자 설정의 mcp.json',
      code: json({ servers: { [SERVER_NAME]: { type: 'http', url, ...headers } } }),
      ...optional(login('서버 목록에서 erdhub를 시작하면 로그인 창이 열립니다.')),
    },
    {
      id: 'gemini',
      label: 'Gemini CLI',
      where: '~/.gemini/settings.json',
      code: json({ mcpServers: { [SERVER_NAME]: { httpUrl: url, ...headers } } }),
      ...optional(login(`Gemini CLI에서 /mcp auth ${SERVER_NAME}를 입력해 로그인하세요.`)),
    },
    {
      id: 'windsurf',
      label: 'Windsurf',
      where: '~/.codeium/windsurf/mcp_config.json',
      code: json({ mcpServers: { [SERVER_NAME]: { serverUrl: url, ...headers } } }),
    },
    {
      id: 'json',
      label: '그 밖의 클라이언트',
      where: 'MCP 설정 파일(Streamable HTTP)',
      code: json({ mcpServers: { [SERVER_NAME]: { type: 'http', url, ...headers } } }),
    },
  ];
}

const optional = (after: string | undefined) => (after ? { after } : {});
