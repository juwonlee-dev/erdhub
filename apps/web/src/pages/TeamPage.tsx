import {
  Check,
  ExternalLink,
  LogOut,
  MoreHorizontal,
  Pencil,
  Plus,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api, ApiError } from '../api';
import { useAuth } from '../auth-context';
import { Avatar } from '../components/Avatar';
import { Page } from '../components/Layout';
import { Menu } from '../components/Menu';
import { NOTIFIED } from '../notifications';
import {
  listDiagrams,
  patchDiagram,
  thumbnailUrl,
  type Diagram,
  type ShareRole,
} from '../diagrams';
import {
  deleteTeam,
  getTeam,
  inviteMember,
  isTeamAdmin,
  patchTeam,
  removeMember,
  respondInvite,
  setMemberRole,
  teamDiagrams,
  TEAM_ROLE_LABEL,
  type TeamDetail,
  type TeamDiagram,
  type TeamMember,
  type TeamRole,
} from '../teams';

const dateFmt = new Intl.DateTimeFormat('ko', { dateStyle: 'medium' });

const CAN: Record<ShareRole, string> = {
  EDITOR: '편집 가능',
  COMMENTER: '댓글 가능',
  VIEWER: '보기 가능',
};

/** 팀 페이지: 정보, 팀원·초대·역할, 팀 ERD */
export function TeamPage() {
  const { id = '' } = useParams();
  const { me } = useAuth();
  const navigate = useNavigate();
  const [data, setData] = useState<TeamDetail | null>(null);
  const [erds, setErds] = useState<TeamDiagram[]>([]);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  /** 팀으로 옮길 수 있는 내 개인 ERD */
  const [mine, setMine] = useState<Diagram[]>([]);

  const load = useCallback(
    () =>
      getTeam(id)
        .then(async (d) => {
          const list = d.accepted ? await teamDiagrams(id) : [];
          const own = d.accepted ? (await listDiagrams()).diagrams : [];
          setData(d);
          setErds(list);
          setMine(own.filter((x) => x.role === 'OWNER' && !x.team && x.owner.id === me?.id));
          setError('');
        })
        .catch((e: unknown) => setError((e as Error).message)),
    [id, me?.id],
  );
  useEffect(() => {
    void load();
    // 초대 수락·거절, 팀원 변동을 바로 반영
    const on = () => void load();
    window.addEventListener(NOTIFIED, on);
    return () => window.removeEventListener(NOTIFIED, on);
  }, [load]);

  const run = (p: Promise<unknown>) =>
    void p.then(load).catch((e: unknown) => setError((e as Error).message));

  if (!data) {
    return <Page>{error ? <div className="alert alert-error">{error}</div> : null}</Page>;
  }
  const { team, myRole, accepted, members } = data;
  const admin = accepted && isTeamAdmin(myRole);

  const newErd = async () => {
    try {
      const r = await api<{ diagram: Diagram }>('/api/diagrams', {
        method: 'POST',
        json: { teamId: id },
      });
      void navigate(`/d/${r.diagram.id}`);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <Page>
      <div className="page-head">
        <div>
          <h1>{team.name}</h1>
          {team.description && <p>{team.description}</p>}
          {team.url && (
            <a className="hint" href={team.url} target="_blank" rel="noopener noreferrer nofollow">
              {team.url} <ExternalLink size={12} />
            </a>
          )}
        </div>
        <div className="page-actions">
          {admin && (
            <button type="button" className="btn" onClick={() => setEditing(true)}>
              <Pencil size={16} />팀 정보 수정
            </button>
          )}
          {accepted && myRole !== 'OWNER' && (
            <button
              type="button"
              className="btn"
              onClick={() =>
                confirm(`${team.name} 팀을 나갈까요?`) &&
                void removeMember(id, me!.id)
                  .then(() => navigate('/teams'))
                  .catch((e: unknown) => setError((e as Error).message))
              }
            >
              <LogOut size={16} />
              나가기
            </button>
          )}
          {myRole === 'OWNER' && (
            <button
              type="button"
              className="btn btn-danger-outline"
              onClick={() =>
                confirm(
                  `${team.name} 팀을 삭제할까요? 팀 ERD는 각 작성자의 개인 ERD로 남습니다.`,
                ) &&
                void deleteTeam(id)
                  .then(() => navigate('/teams'))
                  .catch((e: unknown) => setError((e as Error).message))
              }
            >
              <Trash2 size={16} />팀 삭제
            </button>
          )}
        </div>
      </div>
      {error && <div className="alert alert-error">{error}</div>}

      {!accepted && (
        <div className="alert alert-warning invite-banner">
          <span className="grow">
            이 팀에 초대받았습니다. 수락하면 팀 ERD를 함께 편집할 수 있습니다.
          </span>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => run(respondInvite(id, true))}
          >
            <Check size={14} />
            수락
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => void respondInvite(id, false).then(() => navigate('/teams'))}
          >
            <X size={14} />
            거절
          </button>
        </div>
      )}

      <div className="stack">
        {editing && (
          <TeamInfoForm
            team={team}
            onDone={() => {
              setEditing(false);
              void load();
            }}
          />
        )}

        {accepted && (
          <section className="card" aria-label="팀 ERD">
            <div className="card-head row-head">
              <h2>팀 ERD</h2>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => void newErd()}
              >
                <Plus size={14} />새 팀 ERD
              </button>
            </div>
            <div className="card-body">
              {erds.length === 0 ? (
                <p className="hint">아직 팀 ERD가 없습니다.</p>
              ) : (
                <ul className="diagram-grid team-erds">
                  {erds.map((d) => (
                    <li key={d.id} className="card diagram-card">
                      <Link to={`/d/${d.id}`} className="diagram-link">
                        <span className="diagram-thumb" aria-hidden="true">
                          {thumbnailUrl(d) && <img src={thumbnailUrl(d)!} alt="" loading="lazy" />}
                        </span>
                        <span className="diagram-name">{d.name}</span>
                        {d.description && <span className="diagram-desc">{d.description}</span>}
                        <span className="diagram-owner">
                          <Avatar url={d.ownerAvatarUrl} name={d.ownerName} size={18} />
                          {d.ownerName}
                        </span>
                        <span className="diagram-meta">
                          엔티티 {d.entityCount}개 · {dateFmt.format(new Date(d.updatedAt))}
                        </span>
                        <span className="diagram-badges">
                          {d.tags.map((tag) => (
                            <span key={tag} className="badge tag">
                              #{tag}
                            </span>
                          ))}
                        </span>
                      </Link>
                      {(admin || d.ownerId === me?.id) && (
                        <Menu
                          label={`${d.name} 메뉴`}
                          triggerClass="icon-btn diagram-menu"
                          trigger={<MoreHorizontal size={18} />}
                        >
                          <button
                            type="button"
                            role="menuitem"
                            className="menu-item danger"
                            onClick={() =>
                              confirm(
                                `[${d.name}]을(를) 팀에서 뺄까요? ${d.ownerName}님의 개인 ERD가 됩니다.`,
                              ) && run(patchDiagram(d.id, { teamId: null }))
                            }
                          >
                            <X size={15} /> 팀에서 빼기
                          </button>
                        </Menu>
                      )}
                      <div className="team-erd-role">
                        {admin ? (
                          <select
                            className="input select-sm"
                            aria-label={`${d.name} 팀원 권한`}
                            value={d.teamRole}
                            onChange={(e) =>
                              run(patchDiagram(d.id, { teamRole: e.target.value as ShareRole }))
                            }
                          >
                            {(Object.keys(CAN) as ShareRole[]).map((r) => (
                              <option key={r} value={r}>
                                팀원 {CAN[r]}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span className="hint">팀원 {CAN[d.teamRole]}</span>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              {mine.length > 0 && (
                <label className="team-import">
                  <span className="label">내 ERD를 팀으로 옮기기</span>
                  <select
                    className="input select-sm"
                    aria-label="팀으로 옮길 내 ERD"
                    value=""
                    onChange={(e) =>
                      e.target.value && run(patchDiagram(e.target.value, { teamId: id }))
                    }
                  >
                    <option value="">ERD 선택…</option>
                    {mine.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <p className="hint">
                팀 소유자·관리자는 모든 팀 ERD를 편집하고 공유·권한을 바꿀 수 있습니다. 팀원 권한은
                ERD마다 정합니다.
              </p>
            </div>
          </section>
        )}

        <section className="card" aria-label="팀원">
          <div className="card-head">
            <h2>팀원</h2>
          </div>
          <div className="card-body">
            {admin && <InviteForm teamId={id} onInvited={() => void load()} />}
            <ul className="plain-list">
              {members.map((m) => (
                <MemberRow
                  key={m.userId}
                  m={m}
                  me={me!.id}
                  myRole={accepted ? myRole : null}
                  onRole={(role) => {
                    if (
                      role === 'OWNER' &&
                      !confirm(`${m.name}님에게 소유권을 넘길까요? 나는 관리자가 됩니다.`)
                    )
                      return;
                    run(setMemberRole(id, m.userId, role));
                  }}
                  onRemove={() =>
                    confirm(
                      m.accepted
                        ? `${m.name}님을 팀에서 내보낼까요?`
                        : `${m.name}님 초대를 취소할까요?`,
                    ) && run(removeMember(id, m.userId))
                  }
                />
              ))}
            </ul>
          </div>
        </section>
      </div>
    </Page>
  );
}

function MemberRow({
  m,
  me,
  myRole,
  onRole,
  onRemove,
}: {
  m: TeamMember;
  me: string;
  myRole: TeamRole | null;
  onRole: (r: TeamRole) => void;
  onRemove: () => void;
}) {
  // 소유자는 누구든, 관리자는 일반 팀원만 바꾸거나 내보낸다
  const manage =
    m.userId !== me &&
    m.role !== 'OWNER' &&
    (myRole === 'OWNER' || (myRole === 'ADMIN' && m.role === 'MEMBER'));
  return (
    <li className="list-row member-row">
      <Avatar url={m.avatarUrl} name={m.name} size={32} />
      <span className="grow member-name">
        <strong>{m.name}</strong>
        <span className="hint">@{m.publicId}</span>
      </span>
      {!m.accepted && <span className="badge plain">초대 중</span>}
      {manage && m.accepted ? (
        <select
          className="input select-sm"
          aria-label={`${m.name} 역할`}
          value={m.role}
          onChange={(e) => onRole(e.target.value as TeamRole)}
        >
          {myRole === 'OWNER' && <option value="OWNER">소유자(이전)</option>}
          <option value="ADMIN">관리자</option>
          <option value="MEMBER">팀원</option>
        </select>
      ) : (
        m.accepted && <span className="badge plain">{TEAM_ROLE_LABEL[m.role]}</span>
      )}
      {manage && (
        <button
          type="button"
          className="icon-btn"
          aria-label={m.accepted ? `${m.name} 내보내기` : `${m.name} 초대 취소`}
          onClick={onRemove}
        >
          <X size={16} />
        </button>
      )}
    </li>
  );
}

function InviteForm({ teamId, onInvited }: { teamId: string; onInvited: () => void }) {
  const [user, setUser] = useState('');
  const [error, setError] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void inviteMember(teamId, user.trim())
      .then(() => {
        setUser('');
        setError('');
        onInvited();
      })
      .catch((err: unknown) => setError((err as Error).message));
  };
  return (
    <form className="invite-form" onSubmit={submit}>
      <div className="field grow">
        <label className="label" htmlFor="invite-id">
          팀원 초대
        </label>
        <input
          id="invite-id"
          className="input"
          value={user}
          onChange={(e) => setUser(e.target.value)}
          placeholder="공개 ID 또는 이메일(예: kim, kim@example.com)"
          aria-invalid={!!error}
          autoCapitalize="off"
          spellCheck={false}
        />
      </div>
      <button type="submit" className="btn btn-primary" disabled={!user.trim()}>
        <UserPlus size={16} />
        초대
      </button>
      {error && <span className="field-error">{error}</span>}
    </form>
  );
}

function TeamInfoForm({ team, onDone }: { team: TeamDetail['team']; onDone: () => void }) {
  const [form, setForm] = useState({
    name: team.name,
    description: team.description,
    url: team.url,
  });
  const [error, setError] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void patchTeam(team.id, form)
      .then(onDone)
      .catch((err: unknown) => setError(err instanceof ApiError ? err.message : String(err)));
  };
  const field = (k: keyof typeof form, label: string, max: number) => (
    <div className="field">
      <label className="label" htmlFor={`team-${k}`}>
        {label}
      </label>
      <input
        id={`team-${k}`}
        className="input"
        value={form[k]}
        maxLength={max}
        onChange={(e) => setForm((f) => ({ ...f, [k]: e.target.value }))}
      />
    </div>
  );
  return (
    <form className="card" onSubmit={submit} noValidate>
      <div className="card-head">
        <h2>팀 정보</h2>
      </div>
      <div className="card-body">
        {error && <div className="alert alert-error">{error}</div>}
        {field('name', '팀 이름', 50)}
        {field('description', '설명', 500)}
        {field('url', '홈페이지', 300)}
      </div>
      <div className="card-foot">
        <button type="button" className="btn" onClick={onDone}>
          취소
        </button>
        <button type="submit" className="btn btn-primary" disabled={!form.name.trim()}>
          저장
        </button>
      </div>
    </form>
  );
}
