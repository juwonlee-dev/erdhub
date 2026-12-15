import { Check, Plus, Users, X } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { ApiError } from '../api';
import { Page } from '../components/Layout';
import { NOTIFIED } from '../notifications';
import { createTeam, listTeams, respondInvite, TEAM_ROLE_LABEL, type TeamSummary } from '../teams';

/** 내 팀 목록, 받은 초대, 새 팀 만들기 */
export function TeamsPage() {
  const [data, setData] = useState<{ teams: TeamSummary[]; invites: TeamSummary[] } | null>(null);
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);

  const load = () =>
    listTeams()
      .then(setData)
      .catch((e: unknown) => setError((e as Error).message));
  useEffect(() => {
    void load();
    // 팀 초대를 받거나 다른 곳(알림)에서 답하면 바로 반영
    const on = () => void load();
    window.addEventListener(NOTIFIED, on);
    return () => window.removeEventListener(NOTIFIED, on);
  }, []);

  // 수락하면 "내 팀"으로, 거절하면 목록에서 빠진다(이 화면에 그대로 머문다)
  const answer = (id: string, accept: boolean) =>
    void respondInvite(id, accept)
      .then(load)
      .catch((e: unknown) => setError((e as Error).message));

  return (
    <Page>
      <div className="page-head">
        <div>
          <h1>팀</h1>
          <p>팀을 만들어 팀원과 ERD를 함께 관리합니다.</p>
        </div>
        <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>
          <Plus size={16} />새 팀
        </button>
      </div>
      {error && <div className="alert alert-error">{error}</div>}
      {creating && <NewTeamForm onCancel={() => setCreating(false)} />}

      {data && data.invites.length > 0 && (
        <section className="card team-invites" aria-label="받은 초대">
          <div className="card-head">
            <h2>받은 초대</h2>
          </div>
          <ul className="card-body plain-list">
            {data.invites.map((t) => (
              <li key={t.id} className="list-row">
                <span className="grow">
                  <strong>{t.name}</strong>
                  <span className="hint"> · 팀원 {t.memberCount}명</span>
                </span>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => answer(t.id, true)}
                >
                  <Check size={14} />
                  수락
                </button>
                <button type="button" className="btn btn-sm" onClick={() => answer(t.id, false)}>
                  <X size={14} />
                  거절
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {data && data.teams.length === 0 && !creating && (
        <section className="empty">
          <div className="icon">
            <Users size={28} />
          </div>
          <h2>아직 팀이 없습니다</h2>
          <p>팀을 만들고 팀원을 초대하면 팀 ERD를 함께 편집할 수 있습니다.</p>
        </section>
      )}
      {data && data.teams.length > 0 && (
        <ul className="diagram-grid">
          {data.teams.map((t) => (
            <li key={t.id} className="card diagram-card">
              <Link to={`/team/${t.id}`} className="diagram-link">
                <span className="diagram-name">{t.name}</span>
                {t.description && <span className="diagram-desc">{t.description}</span>}
                <span className="diagram-meta">
                  {TEAM_ROLE_LABEL[t.role]} · 팀원 {t.memberCount}명
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Page>
  );
}

function NewTeamForm({ onCancel }: { onCancel: () => void }) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [members, setMembers] = useState('');
  const [error, setError] = useState<{ message: string; field?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const { team } = await createTeam({
        name,
        description,
        members: members.split(/[\s,]+/).filter(Boolean),
      });
      void navigate(`/team/${team.id}`);
    } catch (err) {
      setError({
        message: (err as Error).message,
        ...(err instanceof ApiError && err.field ? { field: err.field } : {}),
      });
      setBusy(false);
    }
  }

  return (
    <form className="card new-team" onSubmit={(e) => void submit(e)} noValidate>
      <div className="card-head">
        <h2>새 팀</h2>
      </div>
      <div className="card-body">
        {error && <div className="alert alert-error">{error.message}</div>}
        <div className="field">
          <label className="label" htmlFor="team-name">
            팀 이름
          </label>
          <input
            id="team-name"
            className="input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={50}
            required
            autoFocus
          />
        </div>
        <div className="field">
          <label className="label" htmlFor="team-desc">
            설명
          </label>
          <input
            id="team-desc"
            className="input"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            maxLength={500}
          />
        </div>
        <div className="field">
          <label className="label" htmlFor="team-members">
            초대할 사람(공개 ID 또는 이메일, 쉼표로 구분)
          </label>
          <input
            id="team-members"
            className="input"
            value={members}
            onChange={(e) => setMembers(e.target.value)}
            placeholder="예: kim, lee@example.com"
            autoCapitalize="off"
            spellCheck={false}
          />
          <span className="hint">초대받은 사람은 알림에서 수락하면 팀원이 됩니다.</span>
        </div>
      </div>
      <div className="card-foot">
        <button type="button" className="btn" onClick={onCancel}>
          취소
        </button>
        <button type="submit" className="btn btn-primary" disabled={busy || !name.trim()}>
          만들기
        </button>
      </div>
    </form>
  );
}
