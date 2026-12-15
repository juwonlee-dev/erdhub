import * as Y from 'yjs';

/** 히스토리 패널의 변경 기록(문서에 함께 저장되어 모든 참여자가 본다) */
export interface LogEntry {
  /** formatChange로 만든 설명 */
  message: string;
  user: string;
  at: number;
}

/** 오래된 것부터 지워 이 개수만 남긴다 */
export const LOG_LIMIT = 200;
/** 기록 자체는 Undo 대상이 아니다 */
export const LOG_ORIGIN = 'log';
/** 같은 사람이 같은 대상을 이 시간 안에 이어서 고치면 한 줄로 합친다(셀 입력 등) */
const MERGE_MS = 10_000;

export const logOf = (doc: Y.Doc) => doc.getArray<LogEntry>('log');

export function appendLog(doc: Y.Doc, entry: LogEntry): void {
  const log = logOf(doc);
  doc.transact(() => {
    const last = log.length ? log.get(log.length - 1) : undefined;
    if (
      last &&
      last.message === entry.message &&
      last.user === entry.user &&
      entry.at - last.at < MERGE_MS
    ) {
      log.delete(log.length - 1, 1);
    }
    log.push([entry]);
    if (log.length > LOG_LIMIT) log.delete(0, log.length - LOG_LIMIT);
  }, LOG_ORIGIN);
}

/** 최신순 */
export function readLog(doc: Y.Doc): LogEntry[] {
  return logOf(doc).toArray().reverse();
}
