import type { Mail } from './mail.js';

/** 안내 메일 한 통의 내용. 같은 내용을 글자만 있는 형식과 디자인한 형식으로 함께 보낸다 */
export interface Notice {
  tone: 'ok' | 'bad' | 'info';
  /** 상태 표시("결제 실패" 등) */
  tag: string;
  title: string;
  body: string;
  rows: [label: string, value: string][];
  action: { label: string; url: string };
  footer: string;
}

const TONE = {
  ok: 'background:#ecfdf3;color:#067647',
  bad: 'background:#fef3f2;color:#b42318',
  info: 'background:#eeeefc;color:#4b4bc8',
};
const FONT = "font-family:'Apple SD Gothic Neo','Malgun Gothic',system-ui,sans-serif";

const esc = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** 메일 프로그램은 flex·외부 CSS·SVG를 잘 지원하지 않아 표와 인라인 스타일, PNG 로고로 그린다 */
export function noticeMail(n: Notice, webOrigin: string): Omit<Mail, 'to'> {
  const text = [
    n.title,
    n.body,
    n.rows.map(([k, v]) => `${k}: ${v}`).join('\n'),
    `${n.action.label}: ${n.action.url}`,
    n.footer,
  ]
    .filter(Boolean)
    .join('\n\n');

  const rows = n.rows
    .map(([k, v], i) => {
      const line = i ? 'border-top:1px solid #e4e7ec;' : '';
      return `<tr>
<td width="96" valign="top" style="${line}padding:11px 12px 11px 0;font-size:14px;line-height:22px;color:#667085">${esc(k)}</td>
<td valign="top" style="${line}padding:11px 0;font-size:14px;line-height:22px;font-weight:600;color:#101828;word-break:break-word">${esc(v)}</td>
</tr>`;
    })
    .join('\n');

  const html = `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(n.title)}</title>
</head>
<body style="margin:0;background:#f7f8fa">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f7f8fa;${FONT};word-break:keep-all">
<tr><td align="center" style="padding:32px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #e4e7ec;border-radius:14px;border-collapse:separate;text-align:left">
<tr><td style="padding:20px 28px;border-bottom:1px solid #e4e7ec;font-size:17px;line-height:28px;font-weight:700;color:#101828"><img src="${esc(webOrigin)}/mail-logo.png" width="28" height="28" alt="" style="vertical-align:middle;margin-right:10px;border:0">ERDHub</td></tr>
<tr><td style="padding:30px 28px 34px">
<span style="display:inline-block;padding:4px 10px;border-radius:999px;font-size:13px;line-height:18px;font-weight:700;${TONE[n.tone]}">${esc(n.tag)}</span>
<h1 style="margin:16px 0 0;font-size:23px;line-height:1.35;color:#101828">${esc(n.title)}</h1>
<p style="margin:14px 0 0;font-size:15px;line-height:25px;color:#475467">${esc(n.body)}</p>
${
  rows &&
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:18px;background:#f7f8fa;border-radius:10px;border-collapse:separate"><tr><td style="padding:6px 18px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">
${rows}
</table>
</td></tr></table>`
}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:24px"><tr><td align="center" bgcolor="#5b5bd6" style="border-radius:10px"><a href="${esc(n.action.url)}" style="display:block;padding:13px 24px;font-size:15px;line-height:22px;font-weight:700;color:#ffffff;text-decoration:none">${esc(n.action.label)}</a></td></tr></table>
</td></tr>
</table>
<p style="margin:20px 8px 0;font-size:12px;line-height:20px;color:#667085">${esc(n.footer)}</p>
</td></tr>
</table>
</body>
</html>`;
  return { subject: `[ERDHub] ${n.title}`, text, html };
}
