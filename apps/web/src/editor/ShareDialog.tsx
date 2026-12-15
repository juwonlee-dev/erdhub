import { Code, Copy, Globe, Link2, Lock, Users, X } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { useAuth } from '../auth-context';
import { Avatar } from '../components/Avatar';
import {
  listShares,
  patchDiagram,
  putShare,
  removeShare,
  type GeneralAccess,
  type Share,
  type ShareRole,
} from '../diagrams';
import { useDiagram } from './diagram-context';
import { copyText } from './files';
import { useUi } from './ui';

/** 역할: 행 오른쪽에 붙는 짧은 말 */
const CAN: Record<ShareRole, string> = {
  EDITOR: '편집 가능',
  COMMENTER: '댓글 가능',
  VIEWER: '보기 가능',
};
const SHARE_ROLES: ShareRole[] = ['EDITOR', 'COMMENTER', 'VIEWER'];

const ACCESS: Record<GeneralAccess, { label: string; desc: string }> = {
  RESTRICTED: { label: '비공개', desc: '초대한 사람과 팀원만 열 수 있습니다.' },
  LINK: { label: '링크 공유', desc: '링크를 받은 사람은 누구나 열 수 있습니다.' },
  PUBLIC: { label: '공개', desc: '라이브러리에 올라가고, 누구나 볼 수 있습니다.' },
};
const ACCESS_ICON = { RESTRICTED: Lock, LINK: Link2, PUBLIC: Globe };

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * 공유: 위에서 초대, 공개 범위, 아래 "액세스 권한이 있는 사용자"에
 * 팀·사람을 한 목록으로. 관리 권한(ERD 소유자, 팀 ERD면 팀 소유자·관리자)이 없으면 보기만
 */
export function ShareDialog({ open, onClose }: { open: boolean; onClose(): void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const state = useDiagram();

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  if (!state) return null;
  return (
    <dialog
      ref={ref}
      className="dialog share-dialog"
      aria-labelledby="share-title"
      onClose={onClose}
    >
      {open && <ShareBody onClose={() => ref.current?.close()} />}
    </dialog>
  );
}

function ShareBody({ onClose }: { onClose(): void }) {
  const { diagram, setDiagram } = useDiagram()!;
  const { me } = useAuth();
  const toast = useUi((s) => s.toast);
  const manage = diagram.role === 'OWNER';
  const [shares, setShares] = useState<Share[] | null>(null);
  const [publicId, setPublicId] = useState('');
  const [role, setRole] = useState<ShareRole>('EDITOR');
  const [error, setError] = useState('');
  const [embed, setEmbed] = useState(false);

  useEffect(() => {
    listShares(diagram.id)
      .then(setShares)
      .catch((e: unknown) => setError(message(e)));
  }, [diagram.id]);

  const run = async (fn: () => Promise<void>) => {
    setError('');
    try {
      await fn();
    } catch (e) {
      setError(message(e));
    }
  };

  const invite = (e: FormEvent) => {
    e.preventDefault();
    if (!publicId.trim()) return;
    void run(async () => {
      const { share } = await putShare(diagram.id, publicId.trim(), role);
      setShares((s) => [...(s ?? []).filter((x) => x.user.id !== share.user.id), share]);
      setPublicId('');
    });
  };

  const change = (s: Share, r: ShareRole | 'REMOVE') =>
    run(async () => {
      if (r === 'REMOVE') {
        await removeShare(diagram.id, s.user.id);
        setShares((list) => (list ?? []).filter((x) => x.user.id !== s.user.id));
      } else {
        await putShare(diagram.id, s.user.publicId, r);
        setShares((list) =>
          (list ?? []).map((x) => (x.user.id === s.user.id ? { ...x, role: r } : x)),
        );
      }
    });

  const access = (patch: Parameters<typeof patchDiagram>[1]) =>
    run(async () => setDiagram(await patchDiagram(diagram.id, patch)));

  const you = (id: string) => (id === me?.id ? ' (나)' : '');

  return (
    <>
      <div className="dialog-body">
        <div className="dialog-title-row">
          <h2 id="share-title">공유</h2>
          <button type="button" className="icon-btn" aria-label="닫기" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        {manage ? (
          <form className="share-invite" onSubmit={invite}>
            <div className="share-invite-box">
              <input
                className="input"
                placeholder="공개 ID 또는 이메일"
                aria-label="공개 ID 또는 이메일"
                value={publicId}
                onChange={(e) => setPublicId(e.target.value)}
              />
              <select
                className="share-role"
                aria-label="초대할 역할"
                value={role}
                onChange={(e) => setRole(e.target.value as ShareRole)}
              >
                {SHARE_ROLES.map((r) => (
                  <option key={r} value={r}>
                    {CAN[r]}
                  </option>
                ))}
              </select>
            </div>
            <button className="btn btn-primary" disabled={!publicId.trim()}>
              초대
            </button>
          </form>
        ) : (
          <p className="share-note">
            <Lock size={14} /> 권한은 ERD 소유자
            {diagram.team ? '나 팀 소유자·관리자' : ''}만 바꿀 수 있습니다.
          </p>
        )}

        <section>
          <h3 className="share-caption">공개 범위</h3>
          <div className="segmented" role="radiogroup" aria-label="공개 범위">
            {(Object.keys(ACCESS) as GeneralAccess[]).map((a) => {
              const Icon = ACCESS_ICON[a];
              return (
                <label key={a}>
                  <input
                    type="radio"
                    name="general-access"
                    checked={diagram.generalAccess === a}
                    disabled={!manage}
                    onChange={() => void access({ generalAccess: a })}
                  />
                  <Icon size={15} /> {ACCESS[a].label}
                </label>
              );
            })}
          </div>
          <p className="share-access-desc">
            <span>{ACCESS[diagram.generalAccess].desc}</span>
            {diagram.generalAccess === 'LINK' &&
              (manage ? (
                <select
                  className="share-role"
                  aria-label="링크 사용자 역할"
                  value={diagram.generalRole}
                  onChange={(e) =>
                    void access({ generalRole: e.target.value as 'VIEWER' | 'COMMENTER' })
                  }
                >
                  <option value="VIEWER">{CAN.VIEWER}</option>
                  <option value="COMMENTER">{CAN.COMMENTER}</option>
                </select>
              ) : (
                <span className="share-can">{CAN[diagram.generalRole]}</span>
              ))}
          </p>
        </section>

        <section aria-label="액세스 권한이 있는 사용자">
          <h3 className="share-caption">액세스 권한이 있는 사용자</h3>
          <ul className="share-rows">
            {diagram.team && (
              <li>
                <span className="share-icon">
                  <Users size={16} />
                </span>
                <span className="share-who">
                  <span className="name">{diagram.team.name} 팀원 전체</span>
                  <span className="sub">
                    팀 소유자·관리자는 관리 권한 ·{' '}
                    <Link to={`/team/${diagram.team.id}`}>팀 관리에서 변경</Link>
                  </span>
                </span>
                <span className="share-can">{CAN[diagram.teamRole ?? 'EDITOR']}</span>
              </li>
            )}

            <li>
              <Avatar url={diagram.owner.avatarUrl} name={diagram.owner.name} size={28} />
              <span className="share-who">
                <span className="name">
                  {diagram.owner.name}
                  {you(diagram.owner.id)}
                </span>
                <span className="sub">@{diagram.owner.publicId}</span>
              </span>
              <span className="share-can">소유자</span>
            </li>

            {(shares ?? []).map((s) => (
              <li key={s.user.id}>
                <Avatar url={s.user.avatarUrl} name={s.user.name} size={28} />
                <span className="share-who">
                  <span className="name">
                    {s.user.name}
                    {you(s.user.id)}
                  </span>
                  <span className="sub">@{s.user.publicId}</span>
                </span>
                {manage ? (
                  <select
                    className="share-role"
                    aria-label={`${s.user.name} 역할`}
                    value={s.role}
                    onChange={(e) => void change(s, e.target.value as ShareRole | 'REMOVE')}
                  >
                    {SHARE_ROLES.map((r) => (
                      <option key={r} value={r}>
                        {CAN[r]}
                      </option>
                    ))}
                    <option disabled>──────</option>
                    <option value="REMOVE">액세스 삭제</option>
                  </select>
                ) : (
                  <span className="share-can">{CAN[s.role]}</span>
                )}
              </li>
            ))}
          </ul>
        </section>

        {embed && <EmbedSection />}
        {error && (
          <p className="alert alert-error" role="alert">
            {error}
          </p>
        )}
      </div>
      <div className="dialog-foot share-foot">
        <button
          type="button"
          className="btn"
          onClick={() =>
            void copyText(location.href).then((ok) =>
              toast(ok ? '링크를 복사했습니다.' : '복사하지 못했습니다.'),
            )
          }
        >
          <Link2 size={15} /> 링크 복사
        </button>
        {manage && (
          <button
            type="button"
            className="btn btn-ghost"
            aria-pressed={embed}
            onClick={() => setEmbed((v) => !v)}
          >
            <Code size={15} /> 임베드 코드
          </button>
        )}
        <span className="grow" />
        <button type="button" className="btn btn-primary" onClick={onClose}>
          완료
        </button>
      </div>
    </>
  );
}

/** 다른 사이트에 넣는 읽기 전용 화면(/p/:id) 코드 */
function EmbedSection() {
  const { diagram } = useDiagram()!;
  const [size, setSize] = useState({ w: 600, h: 336 });
  const toast = useUi((s) => s.toast);
  const code = `<iframe width="${size.w}" height="${size.h}" src="${location.origin}/p/${diagram.id}" frameborder="0" allowfullscreen></iframe>`;
  const open = diagram.generalAccess !== 'RESTRICTED';
  const num = (v: string) => Math.max(100, Math.min(4000, Math.round(Number(v) || 0)));
  return (
    <section className="share-embed" aria-label="임베드">
      <div className="share-general">
        <label className="embed-size">
          너비
          <input
            className="input"
            type="number"
            value={size.w}
            onChange={(e) => setSize((s) => ({ ...s, w: num(e.target.value) }))}
          />
        </label>
        <label className="embed-size">
          높이
          <input
            className="input"
            type="number"
            value={size.h}
            onChange={(e) => setSize((s) => ({ ...s, h: num(e.target.value) }))}
          />
        </label>
        <button
          type="button"
          className="btn"
          onClick={() =>
            void copyText(code).then((ok) =>
              toast(ok ? '임베드 코드를 복사했습니다.' : '복사하지 못했습니다.'),
            )
          }
        >
          <Copy size={15} /> 코드 복사
        </button>
      </div>
      <textarea
        className="input embed-code"
        aria-label="임베드 코드"
        readOnly
        rows={3}
        value={code}
        onFocus={(e) => e.currentTarget.select()}
      />
      <p className="hint">
        {open
          ? '읽기 전용으로 보입니다. 다른 사이트에서는 로그인 정보가 전달되지 않습니다.'
          : '"비공개"이면 다른 사이트에서 보이지 않습니다. 링크 공유나 공개로 바꾸세요.'}
      </p>
    </section>
  );
}
