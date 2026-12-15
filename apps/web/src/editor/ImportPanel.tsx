import {
  DomainError,
  mergeData,
  moveItems,
  parseSnapshot,
  toPlain,
  type DiagramData,
  type MergeResult,
  type Position,
} from '@erdhub/domain';
import {
  DIAGRAM_FORMATS,
  detectFormat,
  importDdl,
  type DiagramFormat,
  type ImportResult,
} from '@erdhub/sql';
import { useReactFlow } from '@xyflow/react';
import { FileUp, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import { withBusy } from './busy';
import { useSession } from './context';
import { useReadOnly } from './diagram-context';
import { SidePanel } from './SidePanel';
import { trialFull } from './trial';
import { EMPTY_SELECTION, useUi } from './ui';

export function ImportPanel() {
  const session = useSession();
  const readOnly = useReadOnly() !== null;
  const set = useUi((s) => s.set);
  const toast = useUi((s) => s.toast);
  const rf = useReactFlow();
  const file = useRef<HTMLInputElement>(null);
  const diagramFile = useRef<HTMLInputElement>(null);
  const [sql, setSql] = useState('');
  const [notes, setNotes] = useState<string[]>([]);

  /** 가져오면 체험용 한도를 넘는지(이미 있는 물리명은 건너뛰므로 세지 않는다) */
  const tooMany = (data: Pick<DiagramData, 'entities'>) => {
    const have = new Set(toPlain(session.doc).entities.map((e) => e.pName.toLowerCase()));
    return trialFull(session, data.entities.filter((e) => !have.has(e.pName.toLowerCase())).length);
  };

  /** 가져온 엔티티를 선택하고 화면에 보여 준다 */
  const done = (r: MergeResult, warnings: string[]) => {
    const lines = [...warnings];
    if (r.skipped.length) {
      lines.push(`같은 물리명이 있어 건너뜀: ${r.skipped.join(', ')}`);
    }
    setNotes(lines);
    const n = r.entityIds.length;
    toast(
      n || r.memoIds.length ? `엔티티 ${n}개를 가져왔습니다.` : '새로 가져온 엔티티가 없습니다.',
    );
    if (!n && !r.memoIds.length) return;
    set({ selection: { ...EMPTY_SELECTION, entityIds: r.entityIds, memoIds: r.memoIds } });
    // 노드가 그려진 뒤 맞춘다
    setTimeout(
      () =>
        void rf.fitView({
          nodes: [...r.entityIds, ...r.memoIds].map((id) => ({ id })),
          duration: 300,
          maxZoom: 1,
        }),
      100,
    );
  };

  /** 다이어그램 형식: 새 엔티티는 더하고, 위치만 담는 형식(IDEA)은 같은 이름 엔티티를 그 위치로 옮긴다 */
  const fromDiagram = async (
    format: Pick<DiagramFormat, 'label' | 'read' | 'layoutOnly'>,
    text: string,
  ) => {
    let r: ImportResult;
    try {
      r = await format.read(text);
    } catch (e) {
      setNotes([
        `${format.label} 파일을 읽지 못했습니다: ${e instanceof Error ? e.message : String(e)}`,
      ]);
      return false;
    }
    if (tooMany(r.data)) return false;
    const merged = mergeData(session.doc, r.data);
    if (format.layoutOnly && merged.skipped.length) {
      const byName = new Map(
        toPlain(session.doc).entities.map((e) => [e.pName.toLowerCase(), e.id]),
      );
      const moves: Record<string, Position> = {};
      for (const e of r.data.entities) {
        const id = byName.get(e.pName.toLowerCase());
        if (id && merged.skipped.includes(e.pName)) moves[id] = e.position;
      }
      moveItems(session.doc, { entities: moves });
      toast(`엔티티 ${Object.keys(moves).length}개의 위치를 맞췄습니다.`);
      merged.skipped = [];
    }
    done(merged, r.warnings);
    return true;
  };

  const fromSql = () => {
    // 붙여 넣은 것이 Mermaid·PlantUML·DOT 등이면 그 형식으로 읽는다
    const kind = detectFormat('', sql);
    const format = kind && DIAGRAM_FORMATS.find((f) => f.id === kind);
    if (format) {
      void fromDiagram(format, sql).then((ok) => ok && setSql(''));
      return;
    }
    try {
      const { data, warnings } = importDdl(sql);
      if (!data.entities.length) {
        setNotes(['CREATE TABLE 문을 찾지 못했습니다.', ...warnings]);
        return;
      }
      if (tooMany(data)) return;
      done(mergeData(session.doc, data), warnings);
      setSql('');
    } catch (e) {
      setNotes([`SQL을 읽지 못했습니다: ${e instanceof Error ? e.message : String(e)}`]);
    }
  };

  const fromDiagramFile = async (f: File) => {
    if (/\.erwin$/i.test(f.name)) {
      // erwin 바이너리는 읽는 코드가 커서 고를 때만 불러온다
      const { importErwinBinary } = await import('@erdhub/sql/erwin-binary');
      const bytes = new Uint8Array(await f.arrayBuffer());
      await fromDiagram({ label: 'erwin', read: async () => importErwinBinary(bytes) }, '');
      return;
    }
    const text = await f.text();
    const kind = detectFormat(f.name, text);
    const format = kind && DIAGRAM_FORMATS.find((x) => x.id === kind);
    if (!format) {
      setNotes([`${f.name}: 지원하는 다이어그램 형식이 아닙니다.`]);
      return;
    }
    await fromDiagram(format, text);
  };

  const fromFile = async (f: File) => {
    try {
      const data = parseSnapshot(JSON.parse(await f.text()) as unknown);
      if (tooMany(data)) return;
      done(mergeData(session.doc, data), []);
    } catch (e) {
      setNotes([
        e instanceof DomainError ? e.message : '스냅샷 파일을 읽지 못했습니다(JSON 형식 오류).',
      ]);
    }
  };

  return (
    <SidePanel title="가져오기" wide>
      {readOnly && <p className="hint">보기 전용이라 가져올 수 없습니다.</p>}
      <fieldset className="plain-fieldset" disabled={readOnly}>
        <section className="insp-section">
          <h3>SQL(DDL)·다이어그램 텍스트</h3>
          <textarea
            className="textarea code-preview"
            placeholder={
              'CREATE TABLE member (\n  id BIGINT PRIMARY KEY,\n  email VARCHAR(255) NOT NULL\n);'
            }
            aria-label="가져올 SQL·다이어그램 텍스트"
            value={sql}
            spellCheck={false}
            onChange={(e) => setSql(e.target.value)}
            onKeyDown={(e) => e.stopPropagation()}
          />
          <p className="hint">
            MySQL·PostgreSQL·Oracle·SQL Server·SQLite의 CREATE TABLE·ALTER TABLE·COMMENT를 읽습니다.
            Mermaid(erDiagram)·PlantUML·Graphviz 텍스트를 붙여 넣어도 됩니다. 같은 물리명의 테이블은
            건너뜁니다.
          </p>
          <div className="panel-actions">
            <button
              type="button"
              className="btn btn-primary"
              disabled={!sql.trim()}
              onClick={() => void withBusy('가져오는 중…', fromSql)}
            >
              <Upload size={15} /> 텍스트 가져오기
            </button>
          </div>
        </section>
        <section className="insp-section">
          <h3>다이어그램 파일</h3>
          <p className="hint">
            {DIAGRAM_FORMATS.filter((f) => f.id !== 'dot-pos')
              .map((f) => `${f.label}(.${f.ext})`)
              .join(' · ')}
            {' · erwin(.erwin)'}. 형식은 파일 이름과 내용으로 알아냅니다. IDEA .uml은 같은 이름
            엔티티의 위치를 맞춥니다.
          </p>
          <input
            ref={diagramFile}
            type="file"
            accept={[
              ...new Set([...DIAGRAM_FORMATS.flatMap((f) => f.accept.split(',')), '.erwin']),
            ].join(',')}
            hidden
            aria-label="다이어그램 파일"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) void withBusy('가져오는 중…', () => fromDiagramFile(f));
            }}
          />
          <div className="panel-actions">
            <button type="button" className="btn" onClick={() => diagramFile.current?.click()}>
              <FileUp size={15} /> 파일 선택
            </button>
          </div>
        </section>
        <section className="insp-section">
          <h3>스냅샷 JSON</h3>
          <p className="hint">내보내기의 스냅샷 JSON을 지금 ERD에 더합니다.</p>
          <input
            ref={file}
            type="file"
            accept=".json,application/json"
            hidden
            aria-label="스냅샷 파일"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) void withBusy('가져오는 중…', () => fromFile(f));
            }}
          />
          <div className="panel-actions">
            <button type="button" className="btn" onClick={() => file.current?.click()}>
              <FileUp size={15} /> 파일 선택
            </button>
          </div>
        </section>
      </fieldset>
      {notes.length > 0 && (
        <ul className="panel-notes" role="status">
          {notes.map((n, i) => (
            <li key={i}>{n}</li>
          ))}
        </ul>
      )}
    </SidePanel>
  );
}
