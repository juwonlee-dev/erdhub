import { t } from './i18n';

export interface Me {
  id: string;
  publicId: string;
  name: string;
  email: string;
  about: string;
  avatarUrl: string | null;
  wheelMode: 'SCROLL' | 'ZOOM';
  isAdmin: boolean;
  createdAt: string;
}

export interface PublicUser {
  publicId: string;
  name: string;
  about: string;
  avatarUrl: string | null;
  createdAt: string;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly field?: string,
  ) {
    super(message);
  }
}

/** 서버가 점검 중이라고 알리면 보내는 창 이벤트(detail: 안내 문구) */
export const MAINTENANCE_EVENT = 'erdhub:maintenance';

/** 요금제 한도에 걸렸을 때 보내는 창 이벤트(detail: LimitHit). 업그레이드 안내 창이 받는다 */
export const PLAN_LIMIT_EVENT = 'erdhub:plan-limit';
export interface LimitHit {
  message: string;
  plan: 'FREE' | 'PRO' | 'TEAM';
  limit: string;
  /** 내가 요금제를 올려 풀 수 있는지(남의 ERD·팀이면 false) */
  mine: boolean;
}
export const showLimit = (detail: LimitHit) =>
  void window.dispatchEvent(new CustomEvent(PLAN_LIMIT_EVENT, { detail }));

/** 새 UUID. crypto.randomUUID는 https·localhost에서만 있어 직접 만든다 */
export function uuid(): string {
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const hex = Array.from(b, (v) => v.toString(16).padStart(2, '0')).join('');
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}

/**
 * 처리됐는지 모르는 채 실패한 POST의 멱등 키. 1분 안에 같은 요청을 다시 보내면 같은 키를 써서
 * 서버가 이미 처리했으면 또 만들지 않고 처음 결과를 돌려준다
 */
const RETRY_MS = 60_000;
const unsure = new Map<string, { key: string; at: number }>();

export async function api<T>(
  path: string,
  init: RequestInit & { json?: unknown } = {},
): Promise<T> {
  const { json, ...rest } = init;
  const body = json === undefined ? undefined : JSON.stringify(json);
  const headers = new Headers(rest.headers);
  if (body !== undefined) headers.set('content-type', 'application/json');
  const request = `${path}\n${body ?? ''}`;
  let key = '';
  if (rest.method === 'POST') {
    const last = unsure.get(request);
    unsure.delete(request);
    key = last && Date.now() - last.at < RETRY_MS ? last.key : uuid();
    headers.set('idempotency-key', key);
  }
  const keepKey = () => void (key && unsure.set(request, { key, at: Date.now() }));
  let res: Response;
  try {
    res = await fetch(path, {
      ...rest,
      credentials: 'same-origin',
      ...(body === undefined ? {} : { body }),
      headers,
    });
  } catch {
    keepKey();
    throw new ApiError(0, 'NETWORK', t('error.network'));
  }
  if (res.status >= 500) keepKey();
  if (res.status === 204) return undefined as T;
  const data = (await res.json().catch(() => ({}))) as {
    error?: string;
    message?: string;
    field?: string;
    upgrade?: Omit<LimitHit, 'message'>;
  };
  if (data.error === 'PLAN_LIMIT' && data.upgrade) {
    showLimit({ ...data.upgrade, message: data.message ?? '' });
  }
  if (res.status === 503 && data.error === 'MAINTENANCE') {
    window.dispatchEvent(new CustomEvent(MAINTENANCE_EVENT, { detail: data.message ?? '' }));
  }
  if (!res.ok) {
    throw new ApiError(
      res.status,
      data.error ?? 'ERROR',
      data.message ?? res.statusText,
      data.field,
    );
  }
  return data as T;
}

export const loginUrl = (returnTo: string) =>
  `/api/auth/login?returnTo=${encodeURIComponent(returnTo)}`;
