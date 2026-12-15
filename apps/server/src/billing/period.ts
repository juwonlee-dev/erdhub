const DAY_MS = 86_400_000;
const KST_MS = 9 * 60 * 60 * 1000;

export const addDays = (d: Date, n: number) => new Date(d.getTime() + n * DAY_MS);

/** 한국 시간으로 며칠인지(1~31). 매달 결제하는 날 */
export const dayOf = (d: Date) => new Date(d.getTime() + KST_MS).getUTCDate();

/**
 * 한 달 뒤 같은 날(한국 시간). 그 날이 없는 달은 말일이고, 다음 달에는 원래 날짜로 돌아온다
 * (31일 시작: 1/31 → 2/28 → 3/31)
 */
export function nextMonth(from: Date, anchorDay: number): Date {
  const k = new Date(from.getTime() + KST_MS);
  const [year, month] = [k.getUTCFullYear(), k.getUTCMonth()];
  const lastDay = new Date(Date.UTC(year, month + 2, 0)).getUTCDate();
  const timeOfDay = k.getTime() % DAY_MS;
  return new Date(Date.UTC(year, month + 1, Math.min(anchorDay, lastDay)) + timeOfDay - KST_MS);
}

/** 남은 날만큼의 금액(원 미만 버림). 남은 날은 시작 시각 기준 하루 단위로 올려 센다 */
export function prorate(amount: number, start: Date, end: Date, now: Date): number {
  const total = Math.round((end.getTime() - start.getTime()) / DAY_MS);
  const left = Math.ceil((end.getTime() - now.getTime()) / DAY_MS);
  return Math.floor((amount * Math.min(Math.max(left, 0), total)) / total);
}
