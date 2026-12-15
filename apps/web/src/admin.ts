import { api } from './api';
import type { Payment } from './billing';

export interface AdminStats {
  totals: {
    users: number;
    suspended: number;
    teams: number;
    diagrams: number;
    publicDiagrams: number;
    openReports: number;
    activeUsers: number;
    docBytes: number;
  };
  /** 운영 상태. problems가 비어 있으면 정상 */
  ops: {
    problems: { key: string; text: string }[];
    backup: { at: string; failed: string; bytes: number; copied: boolean } | null;
    /** 메일 보내기를 켰는지 */
    mail: boolean;
  };
  daily: { day: string; users: number; diagrams: number }[];
  largest: {
    id: string;
    name: string;
    docSize: number;
    entityCount: number;
    owner: string;
    ownerId: string;
  }[];
  audit: {
    id: string;
    action: string;
    targetType: string;
    targetId: string;
    detail: Record<string, unknown>;
    createdAt: string;
    actor: string | null;
  }[];
}

export interface AdminUserRow {
  id: string;
  publicId: string;
  name: string;
  email: string;
  avatarUrl: string | null;
  createdAt: string;
  lastLoginAt: string | null;
  lastSeenAt: string | null;
  suspendedAt: string | null;
  sessionCount: number;
  diagramCount: number;
  isAdmin: boolean;
}

export type Plan = 'FREE' | 'PRO' | 'TEAM';
export interface Grant {
  id: string;
  /** null이면 무기한 */
  expiresAt: string | null;
  expired: boolean;
  note: string;
}
/** 숫자 한도의 null은 무제한 */
export interface PlanLimits {
  diagrams: number | null;
  editors: number | null;
  snapshots: number | null;
  versionDays: number | null;
  teams: number | null;
  teamMembers: number | null;
  aiWrite: boolean;
  exportFiles: boolean;
}
export interface AdminPlansData {
  /** false면 막지 않고 횟수만 기록한다 */
  enforce: boolean;
  limits: Record<Plan, PlanLimits>;
  hits: { plan: Plan; limitKey: string; hits: number }[];
  grants: (Grant & {
    plan: Plan;
    userId: string | null;
    userName: string | null;
    teamId: string | null;
    teamName: string | null;
  })[];
}

export type SalesPayment = Payment & { payerId: string | null; payer: string | null };
export interface AdminSalesData {
  active: {
    pro: number;
    team: number;
    seats: number;
    /** 해지를 예약하지 않은 구독의 한 달 금액 */
    monthly: number;
    pastDue: number;
    cancelling: number;
  };
  /** 최근 12개월(한국 시간). 환불은 결제한 달에 센다 */
  months: {
    month: string;
    count: number;
    paid: number;
    refunded: number;
    /** 요금제별 순매출 */
    pro: number;
    team: number;
    /** 그달에 시작한 구독과 끝난 구독 수 */
    started: number;
    ended: number;
  }[];
  /** 최근 30일 순매출(한국 시간) */
  days: { day: string; net: number }[];
  /** 30분 넘게 결과를 모르는 결제 */
  stuck: SalesPayment[];
  /** 끝나지 않았거나 거절된 환불 */
  refunds: {
    orderId: string;
    id: string;
    amount: number;
    reason: string;
    status: 'PENDING' | 'FAILED';
    failReason: string;
    at: string;
    payerId: string | null;
    payer: string | null;
  }[];
  recent: SalesPayment[];
}

export interface AdminUserDetail {
  /** 지금 쓰는 요금제(본인 것과 팀 것 중 높은 것) */
  plan: Plan;
  grant: Grant | null;
  payments: Payment[];
  user: {
    id: string;
    publicId: string;
    name: string;
    email: string;
    avatarUrl: string | null;
    about: string;
    isAdmin: boolean;
    createdAt: string;
    lastLoginAt: string | null;
    suspendedAt: string | null;
    suspendReason: string;
  };
  devices: {
    id: string;
    userAgent: string | null;
    ip: string | null;
    createdAt: string;
    lastSeenAt: string;
    expiresAt: string;
    current: boolean;
  }[];
  diagrams: {
    id: string;
    name: string;
    generalAccess: 'RESTRICTED' | 'LINK' | 'PUBLIC';
    entityCount: number;
    viewCount: number;
    docSize: number;
    updatedAt: string;
  }[];
  teams: { id: string; name: string; role: string; grant: Grant | null }[];
}

export type ReportStatus = 'OPEN' | 'RESOLVED' | 'DISMISSED';
export interface AdminReport {
  id: string;
  reason: string;
  detail: string;
  status: ReportStatus;
  createdAt: string;
  resolvedAt: string | null;
  reporter: string | null;
  diagram: { id: string; name: string; generalAccess: string };
  owner: { id: string; name: string; publicId: string };
}

export const adminStats = () => api<AdminStats>('/api/admin/stats');

export function adminUsers(o: { q?: string; filter?: string; offset?: number }) {
  const p = new URLSearchParams({ offset: String(o.offset ?? 0), filter: o.filter ?? 'all' });
  if (o.q) p.set('q', o.q);
  return api<{ users: AdminUserRow[]; total: number; nextOffset: number | null }>(
    `/api/admin/users?${p}`,
  );
}

export const adminUser = (id: string) => api<AdminUserDetail>(`/api/admin/users/${id}`);
export const revokeSession = (id: string, sid: string) =>
  api<void>(`/api/admin/users/${id}/sessions/${sid}`, { method: 'DELETE' });
export const revokeAllSessions = (id: string) =>
  api<void>(`/api/admin/users/${id}/sessions`, { method: 'DELETE' });
export const suspendUser = (id: string, reason: string) =>
  api<void>(`/api/admin/users/${id}/suspend`, { method: 'POST', json: { reason } });
export const unsuspendUser = (id: string) =>
  api<void>(`/api/admin/users/${id}/suspend`, { method: 'DELETE' });
export const unpublishDiagram = (id: string) =>
  api<void>(`/api/admin/diagrams/${id}`, {
    method: 'PATCH',
    json: { generalAccess: 'RESTRICTED' },
  });
export const adminDeleteDiagram = (id: string) =>
  api<void>(`/api/admin/diagrams/${id}`, { method: 'DELETE' });
export const adminReports = (status: ReportStatus) =>
  api<{ reports: AdminReport[] }>(`/api/admin/reports?status=${status}`).then((r) => r.reports);
export const setReportStatus = (id: string, status: ReportStatus) =>
  api<void>(`/api/admin/reports/${id}`, { method: 'PATCH', json: { status } });
export const setMaintenance = (on: boolean, message: string) =>
  api<{ maintenance: { on: boolean; message: string } }>('/api/admin/maintenance', {
    method: 'PUT',
    json: { on, message },
  });

/** 부여 기간(개월). 빈 값은 무기한 */
export const GRANT_PERIODS = [
  ['1', '1개월'],
  ['3', '3개월'],
  ['6', '6개월'],
  ['12', '1년'],
  ['', '무기한'],
] as const;
export const refundPayment = (id: string, amount: number, reason: string) =>
  api<{ result: 'DONE' | 'FAILED' | 'PENDING' }>(`/api/admin/payments/${id}/refund`, {
    method: 'POST',
    json: { amount, reason },
  });
export const adminSales = () => api<AdminSalesData>('/api/admin/sales');
export const adminPlans = () => api<AdminPlansData>('/api/admin/plans');
export const savePlans = (enforce: boolean, limits: AdminPlansData['limits']) =>
  api<unknown>('/api/admin/plans', { method: 'PUT', json: { enforce, limits } });
export const grantPlan = (json: {
  target: 'user' | 'team';
  id: string;
  months: number | null;
  note: string;
}) => api<void>('/api/admin/grants', { method: 'PUT', json });
export const grantEveryone = (months: number | null, note: string) =>
  api<{ count: number }>('/api/admin/grants/everyone', { method: 'POST', json: { months, note } });
export const revokeGrant = (id: string) =>
  api<void>(`/api/admin/grants/${id}`, { method: 'DELETE' });

/** 1,234 KB 같은 크기 표시 */
export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}

/** 브라우저·OS 이름(기기 목록용, 대략) */
export function deviceName(ua: string | null): string {
  if (!ua) return '알 수 없는 기기';
  const os = /Windows/.test(ua)
    ? 'Windows'
    : /iPhone|iPad/.test(ua)
      ? 'iOS'
      : /Android/.test(ua)
        ? 'Android'
        : /Mac OS X/.test(ua)
          ? 'macOS'
          : /Linux/.test(ua)
            ? 'Linux'
            : '';
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /Whale\//.test(ua)
      ? 'Whale'
      : /SamsungBrowser/.test(ua)
        ? 'Samsung Internet'
        : /Chrome\//.test(ua)
          ? 'Chrome'
          : /Firefox\//.test(ua)
            ? 'Firefox'
            : /Safari\//.test(ua)
              ? 'Safari'
              : '';
  return [browser, os].filter(Boolean).join(' · ') || ua.slice(0, 40);
}

export const ACTION_LABEL: Record<string, string> = {
  'session.revoke': '기기 로그아웃',
  'session.revokeAll': '모든 기기 로그아웃',
  'user.suspend': '사용자 정지',
  'user.unsuspend': '정지 해제',
  'diagram.unpublish': 'ERD 공개 중지',
  'diagram.delete': 'ERD 삭제',
  'report.resolved': '신고 처리',
  'report.dismissed': '신고 기각',
  'report.open': '신고 다시 열기',
  'maintenance.on': '점검 시작',
  'maintenance.off': '점검 종료',
  'plan.settings': '요금제 한도 변경',
  'plan.grant': '요금제 부여',
  'plan.grantAll': '모두에게 Pro 부여',
  'plan.revoke': '요금제 거두기',
  'payment.refund': '결제 환불',
};
