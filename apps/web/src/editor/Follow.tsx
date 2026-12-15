import { useReactFlow } from '@xyflow/react';
import { useEffect, useRef } from 'react';
import { usePeers } from './context';
import { useUi } from './ui';

/**
 * 따라가기: 접속자를 누르면 그 사람이 보는 위치·배율을 계속 맞춘다.
 * 내가 다른 행동(누르기·끌기·스크롤·키 입력)을 하거나, 그 사람이 나가면 멈춘다.
 * 접속자 아이콘(.participants)을 누르는 것은 Participants가 처리한다(같은 사람은 해제, 다른 사람은 대상 변경)
 */
/** 목표까지 남은 거리가 약 1/e로 줄어드는 시간 */
const SMOOTH_MS = 60;

export function Follow() {
  const following = useUi((s) => s.following);
  const set = useUi((s) => s.set);
  const peers = usePeers();
  const rf = useReactFlow();
  const target = following === null ? undefined : peers.find((p) => p.clientId === following);
  const view = target?.view;

  // 따라가는 사람이 나가면 멈춘다
  useEffect(() => {
    if (following !== null && !target) set({ following: null });
  }, [following, target, set]);

  // 상대 시점은 약 50ms 간격으로 들쭉날쭉 온다. 매번 애니메이션을 새로 시작하면 가다 서다 하므로
  // 목표만 바꾸고, 매 프레임 남은 거리의 일정 비율씩 다가간다(배율은 로그 단위로)
  const goal = useRef<typeof view>(undefined);
  const frame = useRef(0);
  useEffect(() => {
    goal.current = view;
    if (!view || frame.current) return;
    let last = performance.now();
    const step = (now: number) => {
      const g = goal.current;
      if (!g) {
        frame.current = 0;
        return;
      }
      const pane = document.querySelector('.react-flow');
      const width = pane?.clientWidth ?? 0;
      const height = pane?.clientHeight ?? 0;
      const { x: tx, y: ty, zoom: z } = rf.getViewport();
      const k = 1 - Math.exp(-(now - last) / SMOOTH_MS);
      last = now;
      const cx = (width / 2 - tx) / z;
      const cy = (height / 2 - ty) / z;
      let zoom = Math.exp(Math.log(z) + (Math.log(g.zoom) - Math.log(z)) * k);
      let x = cx + (g.x - cx) * k;
      let y = cy + (g.y - cy) * k;
      // 화면에서 0.5px·배율 0.1% 안으로 들어오면 목표에 붙이고 멈춘다
      const done = Math.abs(zoom / g.zoom - 1) < 0.001 && Math.hypot(g.x - x, g.y - y) * zoom < 0.5;
      if (done) ({ x, y, zoom } = g);
      void rf.setViewport({ x: width / 2 - x * zoom, y: height / 2 - y * zoom, zoom });
      frame.current = done ? 0 : requestAnimationFrame(step);
    };
    frame.current = requestAnimationFrame(step);
  }, [rf, view]);
  useEffect(
    () => () => {
      cancelAnimationFrame(frame.current);
      frame.current = 0;
    },
    [],
  );

  useEffect(() => {
    if (following === null) return;
    const stop = (e: Event) => {
      if (e.target instanceof Element && e.target.closest('.participants')) return;
      set({ following: null });
    };
    const events = ['pointerdown', 'wheel', 'keydown'] as const;
    for (const t of events) document.addEventListener(t, stop, true);
    return () => {
      for (const t of events) document.removeEventListener(t, stop, true);
    };
  }, [following, set]);

  if (!target) return null;
  return (
    <div className="follow-frame" style={{ borderColor: target.user.color }} aria-hidden="true">
      <span className="follow-label" style={{ background: target.user.color }}>
        {target.user.name}님의 화면을 따라가는 중
      </span>
    </div>
  );
}
