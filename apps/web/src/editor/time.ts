const rtf = new Intl.RelativeTimeFormat('ko', { numeric: 'auto' });

/** "방금 전", "3분 전", "어제" … 일주일이 넘으면 날짜 */
export function timeAgo(at: number, now = Date.now()): string {
  const s = Math.round((at - now) / 1000);
  if (s > -45) return '방금 전';
  if (s > -3600) return rtf.format(Math.round(s / 60), 'minute');
  if (s > -86400) return rtf.format(Math.round(s / 3600), 'hour');
  if (s > -86400 * 7) return rtf.format(Math.round(s / 86400), 'day');
  return new Date(at).toLocaleDateString('ko');
}
