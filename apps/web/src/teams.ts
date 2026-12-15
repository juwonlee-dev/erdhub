import { api } from './api';
import type { ShareRole } from './diagrams';

export type TeamRole = 'OWNER' | 'ADMIN' | 'MEMBER';

export const TEAM_ROLE_LABEL: Record<TeamRole, string> = {
  OWNER: '소유자',
  ADMIN: '관리자',
  MEMBER: '팀원',
};

export interface TeamSummary {
  id: string;
  name: string;
  description: string;
  url: string;
  role: TeamRole;
  memberCount: number;
}

export interface TeamMember {
  userId: string;
  role: TeamRole;
  accepted: boolean;
  publicId: string;
  name: string;
  avatarUrl: string | null;
}

export interface TeamDetail {
  team: { id: string; name: string; description: string; url: string; createdAt: string };
  myRole: TeamRole;
  accepted: boolean;
  members: TeamMember[];
}

export interface TeamDiagram {
  id: string;
  name: string;
  description: string;
  entityCount: number;
  updatedAt: string;
  tags: string[];
  ownerId: string;
  ownerName: string;
  ownerAvatarUrl: string | null;
  /** 일반 팀원의 역할(팀 소유자·관리자는 관리 권한) */
  teamRole: ShareRole;
  thumbnailAt: string | null;
}

export const isTeamAdmin = (r: TeamRole) => r === 'OWNER' || r === 'ADMIN';

export const listTeams = () => api<{ teams: TeamSummary[]; invites: TeamSummary[] }>('/api/teams');

export const createTeam = (input: {
  name: string;
  description?: string;
  url?: string;
  members?: string[];
}) => api<{ team: { id: string } }>('/api/teams', { method: 'POST', json: input });

export const getTeam = (id: string) => api<TeamDetail>(`/api/teams/${id}`);

export const patchTeam = (
  id: string,
  patch: { name?: string; description?: string; url?: string },
) => api<unknown>(`/api/teams/${id}`, { method: 'PATCH', json: patch });

export const deleteTeam = (id: string) => api<void>(`/api/teams/${id}`, { method: 'DELETE' });

/** user: 공개 ID 또는 가입한 이메일 */
export const inviteMember = (id: string, user: string) =>
  api<{ members: TeamMember[] }>(`/api/teams/${id}/members`, {
    method: 'POST',
    json: { user },
  });

export const setMemberRole = (id: string, userId: string, role: TeamRole) =>
  api<{ members: TeamMember[] }>(`/api/teams/${id}/members/${userId}`, {
    method: 'PATCH',
    json: { role },
  });

export const removeMember = (id: string, userId: string) =>
  api<void>(`/api/teams/${id}/members/${userId}`, { method: 'DELETE' });

export const respondInvite = (id: string, accept: boolean) =>
  api<void>(`/api/teams/${id}/respond`, { method: 'POST', json: { accept } });

export const teamDiagrams = (id: string) =>
  api<{ diagrams: TeamDiagram[] }>(`/api/teams/${id}/diagrams`).then((r) => r.diagrams);
