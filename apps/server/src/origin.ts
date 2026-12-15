/** 허용한 웹 주소에서 온 요청인지(Origin 헤더) */
export const isAllowedOrigin = (
  opts: { webOrigin: string; extraOrigins?: string[] },
  origin: string | undefined,
) => origin !== undefined && (origin === opts.webOrigin || !!opts.extraOrigins?.includes(origin));

/** 요청이 들어온 웹 주소(허용한 주소일 때만, 아니면 기본 주소). OAuth 발급자·MCP 주소에 쓴다 */
export const publicOrigin = (
  opts: { webOrigin: string; extraOrigins?: string[] },
  protocol: string,
  host: string | undefined,
) => {
  const origin = `${protocol}://${host}`;
  return isAllowedOrigin(opts, origin) ? origin : opts.webOrigin;
};
