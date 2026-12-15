import { Copy, Trash2, X } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { copyDiagram, deleteDiagram, patchDiagram, ROLE_LABEL } from '../diagrams';
import { useDiagram } from './diagram-context';
import { useUi } from './ui';

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** ERD 설정: 이름·설명·태그, 사본·삭제(공유는 ShareDialog) */
export function DiagramSettings({ open, onClose }: { open: boolean; onClose(): void }) {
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
      className="dialog settings-dialog"
      aria-labelledby="settings-title"
      onClose={onClose}
    >
      {open && <SettingsBody onClose={() => ref.current?.close()} />}
    </dialog>
  );
}

function SettingsBody({ onClose }: { onClose(): void }) {
  const { diagram, setDiagram } = useDiagram()!;
  const toast = useUi((s) => s.toast);
  const navigate = useNavigate();
  const canEdit = diagram.role === 'OWNER' || diagram.role === 'EDITOR';
  const owner = diagram.role === 'OWNER';
  const [name, setName] = useState(diagram.name);
  const [description, setDescription] = useState(diagram.description);
  const [tags, setTags] = useState(diagram.tags.join(', '));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const d = await patchDiagram(diagram.id, {
        name,
        description,
        tags: tags
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
      });
      setDiagram(d);
      toast('설정을 저장했습니다.');
      onClose();
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    try {
      const d = await copyDiagram(diagram.id);
      onClose();
      navigate(`/d/${d.id}`);
      toast('사본을 만들었습니다.');
    } catch (err) {
      setError(message(err));
    }
  };

  const remove = async () => {
    if (!confirm(`[${diagram.name}]을(를) 삭제할까요? 되돌릴 수 없습니다.`)) return;
    try {
      await deleteDiagram(diagram.id);
      navigate('/');
    } catch (err) {
      setError(message(err));
    }
  };

  return (
    <form onSubmit={(e) => void save(e)}>
      <div className="dialog-body">
        <div className="dialog-title-row">
          <h2 id="settings-title">ERD 설정</h2>
          <button type="button" className="icon-btn" aria-label="닫기" onClick={onClose}>
            <X size={18} />
          </button>
        </div>
        <label className="field">
          <span className="label">이름</span>
          <input
            className="input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={100}
            disabled={!canEdit}
            required
          />
        </label>
        <label className="field">
          <span className="label">설명</span>
          <textarea
            className="textarea"
            rows={3}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            maxLength={1000}
            disabled={!canEdit}
          />
        </label>
        <label className="field">
          <span className="label">태그</span>
          <input
            className="input"
            value={tags}
            onChange={(e) => setTags(e.target.value)}
            placeholder="쉼표로 구분 (예: 쇼핑몰, 주문)"
            disabled={!canEdit}
          />
        </label>
        <p className="hint">
          내 권한: {ROLE_LABEL[diagram.role]} · 공개 범위와 권한은 상단의 공유 버튼에서 봅니다.
        </p>
        {error && (
          <p className="alert alert-error" role="alert">
            {error}
          </p>
        )}
      </div>
      <div className="dialog-foot">
        <button type="button" className="btn" onClick={() => void copy()}>
          <Copy size={15} /> 사본 만들기
        </button>
        {owner && (
          <button type="button" className="btn btn-danger-outline" onClick={() => void remove()}>
            <Trash2 size={15} /> 삭제
          </button>
        )}
        <span className="spacer" />
        {canEdit && (
          <button className="btn btn-primary" disabled={busy || !name.trim()}>
            저장
          </button>
        )}
      </div>
    </form>
  );
}
