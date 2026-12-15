/**
 * 이름이 겹치면 숫자를 붙인다: base, base2, base3 … 중 비어 있는 가장 작은 것
 * 물리명 비교는 대소문자를 구분하지 않는다(대부분의 DB에서 식별자가 대소문자 무시라 충돌하므로).
 */
export function nameWithNumbering(base: string, existing: Iterable<string>): string {
  const taken = new Set([...existing].map((s) => s.toLowerCase()));
  if (!taken.has(base.toLowerCase())) return base;
  for (let n = 2; ; n++) {
    const candidate = `${base}${n}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
}

export function samePName(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}
