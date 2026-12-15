import { useUi } from './ui';

const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r(null)));

/**
 * 오래 걸리는 작업(내보내기·자동 정렬·가져오기) 동안 화면을 덮어 진행 중임을 알린다.
 * 안내가 먼저 그려진 뒤 fn을 시작하고, 결과가 화면에 그려진 뒤 안내를 걷는다.
 */
export async function withBusy<T>(message: string, fn: () => Promise<T> | T): Promise<T> {
  useUi.getState().set({ busy: message });
  await nextFrame();
  await nextFrame();
  try {
    return await fn();
  } finally {
    await nextFrame();
    await nextFrame();
    useUi.getState().set({ busy: null });
  }
}
