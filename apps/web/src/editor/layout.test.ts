import { describe, expect, it } from 'vitest';
import { computeLayout, groupUnits, type Box, type Item } from './layout';

const boxes: Box[] = Array.from({ length: 40 }, (_, i) => ({
  id: `b${i}`,
  w: 220 + ((i * 37) % 200),
  h: 100 + ((i * 83) % 500),
}));

describe('자동 정렬', () => {
  it.each(['spiral', 'diagonal'] as const)('%s: 겹치지 않는다', async (key) => {
    const p = await computeLayout(key, boxes, []);
    const hits = boxes.flatMap((a, i) =>
      boxes.slice(i + 1).filter((b) => {
        const [q, r] = [p[a.id]!, p[b.id]!];
        return q.x < r.x + b.w && r.x < q.x + a.w && q.y < r.y + b.h && r.y < q.y + a.h;
      }),
    );
    expect(hits).toEqual([]);
  });

  it('대각선: 다음 항목은 항상 오른쪽 아래', async () => {
    const few = boxes.slice(0, 6);
    const p = await computeLayout('diagonal', few, []);
    for (let i = 1; i < few.length; i++) {
      expect(p[few[i]!.id]!.x).toBeGreaterThan(p[few[i - 1]!.id]!.x);
      expect(p[few[i]!.id]!.y).toBeGreaterThan(p[few[i - 1]!.id]!.y);
    }
  });

  it('프레임과 안의 항목, 생명선·활성 구간·메시지 상대는 한 덩어리', () => {
    const items: Item[] = [
      { id: 'frame', x: 0, y: 0, w: 500, h: 500, kind: 'frame' },
      { id: 'in', x: 50, y: 50, w: 100, h: 100 },
      { id: 'out', x: 900, y: 0, w: 100, h: 100 },
      { id: 'l1', x: 1200, y: 0, w: 100, h: 400, kind: 'lifeline' },
      { id: 'act', x: 1245, y: 100, w: 10, h: 80, kind: 'activation' },
      { id: 'l2', x: 1500, y: 0, w: 100, h: 400, kind: 'lifeline' },
    ];
    const ids = (u: Item[][]) => u.map((m) => m.map((i) => i.id).sort());
    const msg = [{ from: 'act', to: 'l2' }];
    expect(ids(groupUnits(items, msg))).toEqual([['frame', 'in'], ['out'], ['act', 'l1', 'l2']]);
    // 프레임 안의 항목만 고르면 프레임은 그대로 두고 고른 것만
    expect(ids(groupUnits(items, msg, new Set(['in', 'out'])))).toEqual([['in'], ['out']]);
    // 프레임을 고르면 안의 항목도 따라간다
    expect(ids(groupUnits(items, msg, new Set(['frame', 'out'])))).toEqual([
      ['frame', 'in'],
      ['out'],
    ]);
  });
});
