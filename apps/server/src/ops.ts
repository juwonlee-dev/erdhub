import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { salesOf } from './billing/sales.js';
import { appSettings } from './db/schema.js';
import { noticeMail, type Notice } from './mail-notice.js';

/** 백업 컨테이너(deploy/backup-loop.sh)가 끝날 때마다 app_settings에 남기는 결과 */
export interface BackupReport {
  /** 마지막으로 시도한 시각 */
  at: string;
  /** dump: 백업 실패, verify: 복원해 보니 안 됨, copy: 다른 장소로 복사 실패, 빈 값: 성공 */
  failed: '' | 'dump' | 'verify' | 'copy';
  bytes: number;
  /** 다른 장소에도 복사하는지 */
  copied: boolean;
  /** 백업 간격(초) */
  every: number;
}
export interface Problem {
  key: keyof typeof LABEL;
  text: string;
}

/** 알림 메일에서 문제마다 앞에 붙는 이름 */
const LABEL = {
  backup: '백업',
  errors: '서버 오류',
  stuck: '결제 확인',
  refunds: '환불',
  mail: '메일',
};
const HOUR = 3_600_000;
/** 예정보다 이만큼 늦으면 백업이 멈춘 것으로 본다 */
const BACKUP_GRACE_MS = 2 * HOUR;
/** 확인 간격(5분) 동안 서버 오류(5xx)가 이만큼 나면 알린다 */
const ERROR_LIMIT = 5;
/** 해결되지 않은 문제는 하루마다 다시 알린다 */
const REMIND_MS = 24 * HOUR;
const BACKUP_TEXT = {
  dump: '백업을 만들지 못했습니다.',
  verify: '백업 파일을 복원해 보니 되지 않습니다. 이 백업으로는 되돌릴 수 없습니다.',
  copy: '백업을 다른 장소로 복사하지 못했습니다. 이 PC의 백업은 정상입니다.',
};

/** 운영 상태 확인과 관리자 알림. PC나 서버가 통째로 꺼진 것은 여기서 알 수 없어 외부 감시가 따로 필요하다 */
export function createOps(app: FastifyInstance) {
  const { db } = app.deps;
  const now = () => (app.deps.clock ?? (() => new Date()))();
  const startedAt = now();
  const told = new Map<Problem['key'], { at: number; text: string }>();
  let errors = 0;
  let recentErrors = 0;

  async function backup(): Promise<BackupReport | null> {
    const [row] = await db.select().from(appSettings).where(eq(appSettings.key, 'backup'));
    return (row?.value as BackupReport | undefined) ?? null;
  }

  async function status() {
    const report = await backup();
    const problems: Problem[] = [];
    const late = report
      ? +now() - Date.parse(report.at) > report.every * 1000 + BACKUP_GRACE_MS
      : +now() - +startedAt > 26 * HOUR;
    if (late) {
      problems.push({
        key: 'backup',
        text: report
          ? `백업이 멈췄습니다. 마지막 백업: ${new Date(report.at).toLocaleString('ko', { timeZone: 'Asia/Seoul' })}`
          : '백업한 기록이 없습니다.',
      });
    } else if (report?.failed) {
      problems.push({ key: 'backup', text: BACKUP_TEXT[report.failed] });
    }
    if (recentErrors >= ERROR_LIMIT)
      problems.push({
        key: 'errors',
        text: `최근 5분 동안 서버 오류가 ${recentErrors}번 났습니다.`,
      });
    if (app.billing.enabled) {
      const { stuck, refunds } = await salesOf(db, now());
      const refused = refunds.filter((r) => r.status === 'FAILED').length;
      if (stuck.length)
        problems.push({
          key: 'stuck',
          text: `결과를 확인하지 못한 결제가 ${stuck.length}건 있습니다.`,
        });
      if (refused) problems.push({ key: 'refunds', text: `거절된 환불이 ${refused}건 있습니다.` });
    }
    if (app.mail.failed) problems.push({ key: 'mail', text: '메일을 보내지 못하고 있습니다.' });
    return { problems, backup: report, mail: app.mail.enabled };
  }

  function tellAdmins(notice: Pick<Notice, 'tone' | 'tag' | 'title' | 'body' | 'rows'>) {
    const mail = noticeMail(
      {
        ...notice,
        action: { label: '관리자 화면 열기', url: `${app.opts.webOrigin}/admin` },
        footer: '관리자로 지정된 주소로만 보내는 운영 알림입니다.',
      },
      app.opts.webOrigin,
    );
    for (const to of app.opts.adminEmails) app.mail.send({ to, ...mail });
  }

  /** 5분마다: 새로 생긴 문제와 해결된 문제를 관리자에게 메일로 알린다 */
  async function check() {
    recentErrors = errors;
    errors = 0;
    const { problems } = await status();
    const at = +now();
    const fresh = problems.filter((p) => at - (told.get(p.key)?.at ?? -Infinity) >= REMIND_MS);
    for (const p of fresh) told.set(p.key, { at, text: p.text });
    const open = new Set(problems.map((p) => p.key));
    const solved = [...told].filter(([key]) => !open.has(key));
    for (const [key] of solved) told.delete(key);

    for (const p of fresh) app.log.warn({ problem: p.key }, p.text);
    if (fresh.length)
      tellAdmins({
        tone: 'bad',
        tag: '확인 필요',
        title: `확인할 문제가 ${fresh.length}건 있습니다`,
        body: '해결되지 않으면 하루마다 다시 알립니다.',
        rows: fresh.map((p) => [LABEL[p.key], p.text]),
      });
    if (solved.length)
      tellAdmins({
        tone: 'ok',
        tag: '해결',
        title: '문제가 해결되었습니다',
        body: '앞서 알린 아래 문제가 풀렸습니다.',
        rows: solved.map(([key, p]) => [LABEL[key], p.text]),
      });
  }

  return {
    status,
    check,
    /** 5xx 응답이 나갈 때마다 */
    countError: () => void errors++,
  };
}

export type Ops = ReturnType<typeof createOps>;
