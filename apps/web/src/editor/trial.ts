import { entitiesOf } from '@erdhub/domain';
import type { DiagramSession } from './session';
import { useUi } from './ui';

/** 로그인 없이 쓰는 체험용 편집기에서 만들 수 있는 엔티티 수 */
export const TRIAL_ENTITIES = 10;

function tell(message: string) {
  useUi.getState().toast(message, {
    tone: 'error',
    // 로그인했으면 로그인 화면이 바로 내 ERD로 보낸다
    action: { label: '내 ERD로 가기', run: () => location.assign('/login') },
  });
}

/** 체험용 편집기라 내보낼 수 없으면 알리고 true */
export function trialNoExport(session: DiagramSession): boolean {
  if (!session.trial) return false;
  tell('체험용 편집기에서는 내보낼 수 없습니다. 로그인한 뒤 내 ERD에서 쓸 수 있습니다.');
  return true;
}

/**
 * 엔티티를 adding개 더하면 체험용 한도를 넘으면 알리고 true.
 * 이미 한도보다 많이 그려 둔 것은 그대로 두고 고칠 수 있다
 */
export function trialFull(session: DiagramSession, adding: number): boolean {
  if (!session.trial || adding < 1) return false;
  if (entitiesOf(session.doc).size + adding <= TRIAL_ENTITIES) return false;
  tell(
    `체험용 편집기에서는 엔티티를 ${TRIAL_ENTITIES}개까지 만들 수 있습니다. 로그인하면 더 그릴 수 있습니다.`,
  );
  return true;
}
