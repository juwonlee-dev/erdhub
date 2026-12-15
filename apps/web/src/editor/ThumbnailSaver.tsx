import { useReactFlow } from '@xyflow/react';
import { useEffect } from 'react';
import type { Transaction } from 'yjs';
import { putThumbnail } from '../diagrams';
import { useSession } from './context';
import { useDiagram, useReadOnly } from './diagram-context';
import { exportThumbnail } from './image-export';

/** 마지막으로 고친 뒤 이만큼 손을 떼면 미리보기를 새로 만든다 */
const IDLE_MS = 15_000;

/** 서버 ERD를 고치면 목록 카드에 보일 미리보기 이미지를 만들어 올린다 */
export function ThumbnailSaver() {
  const d = useDiagram();
  const session = useSession();
  const rf = useReactFlow();
  const readOnly = useReadOnly();
  const id = d && !d.diagram.pending && !readOnly ? d.diagram.id : null;
  const missing = !d?.diagram.thumbnailAt;

  useEffect(() => {
    if (!id) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const save = async () => {
      // 다른 탭을 보고 있으면 다음에 고칠 때 만든다
      if (document.hidden) return;
      const nodes = rf.getNodes();
      if (!nodes.length) return;
      try {
        const png = await exportThumbnail(nodes, rf.getEdges());
        if (png) await putThumbnail(id, png);
      } catch {
        // 오프라인 등: 미리보기는 없어도 된다
      }
    };
    const later = (ms: number) => {
      clearTimeout(timer);
      timer = setTimeout(() => void save(), ms);
    };
    // 이 브라우저에서 고친 것만(다른 사람 편집·저장본 불러오기는 local이 아니다)
    const onTx = (tr: Transaction) => {
      if (tr.local && tr.changed.size > 0) later(IDLE_MS);
    };
    session.doc.on('afterTransaction', onTx);
    // 아직 미리보기가 없는 ERD는 열었을 때 한 번 만든다
    if (missing) later(3000);
    return () => {
      clearTimeout(timer);
      session.doc.off('afterTransaction', onTx);
    };
  }, [id, missing, session, rf]);

  return null;
}
