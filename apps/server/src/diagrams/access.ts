import { and, eq } from 'drizzle-orm';
import type { Db } from '../db/index.js';
import {
  diagramShares,
  diagrams,
  teamMembers,
  type ShareRole,
  type TeamRole,
} from '../db/schema.js';

/** 실효 역할(§2.5). 높을수록 권한이 많다 */
export const ROLES = ['VIEWER', 'COMMENTER', 'EDITOR', 'OWNER'] as const;
export type Role = (typeof ROLES)[number];

export const atLeast = (role: Role | null, min: Role): boolean =>
  role !== null && ROLES.indexOf(role) >= ROLES.indexOf(min);

export const max = (a: Role | null, b: Role | null): Role | null =>
  a === null ? b : b === null ? a : ROLES.indexOf(a) >= ROLES.indexOf(b) ? a : b;

export type DiagramRow = typeof diagrams.$inferSelect;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isDiagramId = (v: string) => UUID.test(v);

/** 팀 ERD에서 팀원의 역할: 팀 소유자·관리자는 ERD 소유자와 같은 관리 권한(공유·팀·삭제), 일반 팀원은 ERD에 정한 역할 */
export const teamAccessRole = (member: TeamRole, diagramTeamRole: ShareRole): Role =>
  member === 'MEMBER' ? diagramTeamRole : 'OWNER';

/** 수락한 팀원이면 팀 역할 */
export async function teamRoleOf(db: Db, teamId: string, userId: string): Promise<TeamRole | null> {
  const [m] = await db
    .select({ role: teamMembers.role })
    .from(teamMembers)
    .where(
      and(
        eq(teamMembers.teamId, teamId),
        eq(teamMembers.userId, userId),
        eq(teamMembers.accepted, true),
      ),
    );
  return m?.role ?? null;
}

/** 실효 권한 = max(소유, 직접 공유, 팀, 일반 액세스). 접근할 수 없으면 role이 null */
export async function accessOf(
  db: Db,
  diagramId: string,
  userId: string | null,
): Promise<{ diagram: DiagramRow; role: Role | null } | null> {
  if (!isDiagramId(diagramId)) return null;
  const [diagram] = await db.select().from(diagrams).where(eq(diagrams.id, diagramId));
  if (!diagram) return null;
  if (userId && diagram.ownerId === userId) return { diagram, role: 'OWNER' };

  let role: Role | null = null;
  if (diagram.generalAccess === 'LINK') role = diagram.generalRole;
  if (diagram.generalAccess === 'PUBLIC') role = 'VIEWER';
  if (userId) {
    const [share] = await db
      .select({ role: diagramShares.role })
      .from(diagramShares)
      .where(and(eq(diagramShares.diagramId, diagramId), eq(diagramShares.userId, userId)));
    role = max(role, share?.role ?? null);
    if (diagram.teamId) {
      const member = await teamRoleOf(db, diagram.teamId, userId);
      if (member) role = max(role, teamAccessRole(member, diagram.teamRole));
    }
  }
  return { diagram, role };
}
