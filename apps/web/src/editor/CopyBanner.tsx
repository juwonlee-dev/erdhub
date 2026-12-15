import { useState } from 'react';
import { useNavigate } from 'react-router';
import * as Y from 'yjs';
import { useAuth } from '../auth-context';
import { createDiagram } from '../diagrams';
import { useSession, useSnapshot } from './context';
import { useDiagram } from './diagram-context';
import { colorFor } from './presence';
import { DiagramSession, docStoreName } from './session';
import { useUi } from './ui';

/**
 * 오프라인에서 고쳤는데 그 사이 권한이 뷰어로 바뀌어 서버가 쓰기를 거부할 때(§2.6):
 * 이 브라우저의 내용을 새 ERD(내 소유)로 옮겨 잃지 않게 한다.
 */
export function CopyBanner() {
  const session = useSession();
  const { net } = useSnapshot();
  const state = useDiagram();
  const { me } = useAuth();
  const toast = useUi((s) => s.toast);
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);

  if (!state || !me || !net.readOnly || net.pending === 0) return null;

  const save = async () => {
    setBusy(true);
    try {
      const d = await createDiagram(
        { id: me.id, publicId: me.publicId, name: me.name, avatarUrl: me.avatarUrl },
        `${state.diagram.name} 사본`,
      );
      const copy = new DiagramSession({
        room: {
          id: d.id,
          user: { id: me.id, name: me.name, avatarUrl: me.avatarUrl, color: colorFor(me.id) },
          connect: !d.pending,
        },
      });
      await copy.ready;
      Y.applyUpdate(copy.doc, Y.encodeStateAsUpdate(session.doc));
      // 이 브라우저(IndexedDB)에 먼저 저장되므로 업로드가 덜 끝나도 새 ERD를 열면 이어서 올라간다
      await new Promise((r) => setTimeout(r, 300));
      copy.destroy();
      // 원본의 거부된 변경은 사본으로 옮겼으니 버린다(다음에 열면 서버 내용으로 다시 받는다).
      // 지금 세션이 닫힌 뒤에 지워진다.
      indexedDB.deleteDatabase(docStoreName(state.diagram.id));
      navigate(`/d/${d.id}`);
      toast('내 사본으로 저장했습니다.');
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), { tone: 'error' });
      setBusy(false);
    }
  };

  return (
    <div className="copy-banner" role="alert">
      <span>편집 권한이 없어 이 브라우저의 변경 {net.pending}건을 저장할 수 없습니다.</span>
      <button
        type="button"
        className="btn btn-primary btn-sm"
        disabled={busy}
        onClick={() => void save()}
      >
        내 사본으로 저장
      </button>
    </div>
  );
}
