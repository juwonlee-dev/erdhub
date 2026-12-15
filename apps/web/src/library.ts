import { api } from './api';

export interface PublicDiagram {
  id: string;
  name: string;
  description: string;
  tags: string[];
  entityCount: number;
  viewCount: number;
  createdAt: string;
  updatedAt: string;
  thumbnailAt: string | null;
  owner: { publicId: string; name: string; avatarUrl: string | null };
}

export interface PublicPage {
  items: PublicDiagram[];
  total: number;
  nextOffset: number | null;
}

export type LibrarySort = 'popular' | 'recent';

export function listLibrary(o: { q?: string; tag?: string; sort: LibrarySort; offset?: number }) {
  const p = new URLSearchParams({ sort: o.sort, offset: String(o.offset ?? 0) });
  if (o.q) p.set('q', o.q);
  if (o.tag) p.set('tag', o.tag);
  return api<PublicPage>(`/api/library?${p}`);
}

export const libraryTags = () =>
  api<{ tags: { tag: string; count: number }[] }>('/api/library/tags').then((r) => r.tags);

export const userDiagrams = (publicId: string, offset = 0) =>
  api<PublicPage>(`/api/users/${encodeURIComponent(publicId)}/diagrams?offset=${offset}`);

export const REPORT_REASONS = {
  SPAM: '스팸·광고',
  ABUSE: '욕설·혐오·괴롭힘',
  COPYRIGHT: '저작권 침해',
  PRIVACY: '개인정보 노출',
  OTHER: '기타',
} as const;
export type ReportReason = keyof typeof REPORT_REASONS;

export const reportDiagram = (id: string, reason: ReportReason, detail: string) =>
  api<{ ok: true }>(`/api/diagrams/${id}/reports`, { method: 'POST', json: { reason, detail } });

export const publicThumbUrl = (d: PublicDiagram) =>
  d.thumbnailAt ? `/api/diagrams/${d.id}/thumbnail?v=${encodeURIComponent(d.thumbnailAt)}` : null;
