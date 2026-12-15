import { ReactFlowProvider } from '@xyflow/react';
import '@xyflow/react/dist/base.css';
import { ExternalLink } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useParams } from 'react-router';
import { LogoMark } from '../components/Logo';
import { getDiagram, type Diagram } from '../diagrams';
import { Canvas } from './Canvas';
import { SessionContext } from './context';
import { DiagramContext } from './diagram-context';
import './editor.css';
import { DiagramSession } from './session';

/** 다른 사이트에 넣는 읽기 전용 보기(/p/:id). 링크 공유·공개 ERD만 보인다 */
export function EmbedPage() {
  const { id = '' } = useParams();
  const [diagram, setDiagram] = useState<Diagram | null>(null);
  const [failed, setFailed] = useState(false);
  const [session, setSession] = useState<DiagramSession | null>(null);

  useEffect(() => {
    let alive = true;
    // 로그인한 소유자가 열어도 여기서는 고치지 않는다
    getDiagram(id)
      .then(({ diagram: d }) => alive && setDiagram({ ...d, role: 'VIEWER' }))
      .catch(() => alive && setFailed(true));
    const s = new DiagramSession({
      room: {
        id,
        user: { id: null, name: '보기', avatarUrl: null, color: '#888' },
        presence: false,
      },
    });
    void s.ready.then(() => alive && setSession(s));
    return () => {
      alive = false;
      setSession(null);
      s.destroy();
    };
  }, [id]);

  useEffect(() => {
    if (diagram) document.title = `${diagram.name} · ERDHub`;
  }, [diagram]);

  if (failed) {
    return (
      <div className="embed-blocked">
        <LogoMark size={28} />
        <p>이 ERD는 볼 수 없습니다. 소유자가 링크 공유나 공개로 바꿔야 합니다.</p>
      </div>
    );
  }
  if (!diagram || !session) return <div className="editor-loading">불러오는 중…</div>;
  return (
    <SessionContext value={session}>
      <DiagramContext value={{ diagram, setDiagram }}>
        <ReactFlowProvider>
          <div className="editor embed">
            <header className="embed-top">
              <LogoMark size={20} />
              <span className="embed-title">{diagram.name}</span>
              <a
                className="btn btn-sm"
                href={`/d/${diagram.id}`}
                target="_blank"
                rel="noopener noreferrer"
              >
                ERDHub에서 열기 <ExternalLink size={13} />
              </a>
            </header>
            <div className="editor-body">
              <Canvas />
            </div>
          </div>
        </ReactFlowProvider>
      </DiagramContext>
    </SessionContext>
  );
}
