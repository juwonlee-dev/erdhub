import { snapshotFile, toPlain } from '@erdhub/domain';
import {
  DIAGRAM_FORMATS,
  DIALECT_LABELS,
  DIALECTS,
  exportDdl,
  exportTypeScript,
  type Dialect,
} from '@erdhub/sql';
import { useReactFlow } from '@xyflow/react';
import {
  Copy,
  Download,
  FileImage,
  FileJson,
  FileSpreadsheet,
  FileText,
  Network,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { showLimit } from '../api';
import { useSession, useSnapshot } from './context';
import { useDiagram } from './diagram-context';
import { exportExcel } from './excel-export';
import { copyText, download, safeName } from './files';
import { withBusy } from './busy';
import { exportImage, pngToPdf } from './image-export';
import { SidePanel } from './SidePanel';
import { trialNoExport } from './trial';
import { EMPTY_SELECTION, useUi } from './ui';

type Tab = 'sql' | 'ts' | 'file';

const OPTIONS = [
  ['primaryKey', 'PK 제약'],
  ['foreignKey', '식별 관계 FK 제약'],
  ['nonIdentifyingForeignKey', '비식별 관계 FK 제약'],
  ['drop', 'DROP TABLE 포함'],
] as const;
type OptionKey = (typeof OPTIONS)[number][0];

export function ExportPanel() {
  const session = useSession();
  const snap = useSnapshot();
  const diagram = useDiagram();
  const toast = useUi((s) => s.toast);
  const set = useUi((s) => s.set);
  const selected = useUi((s) => s.selection.entityIds);
  const rf = useReactFlow();
  const [tab, setTab] = useState<Tab>('sql');
  const [dialect, setDialect] = useState<Dialect>(
    (DIALECTS as readonly string[]).includes(snap.meta.dialect)
      ? (snap.meta.dialect as Dialect)
      : 'mysql',
  );
  const [opts, setOpts] = useState<Record<OptionKey, boolean>>({
    primaryKey: true,
    foreignKey: true,
    nonIdentifyingForeignKey: true,
    drop: false,
  });
  const [onlySelected, setOnlySelected] = useState(false);
  const [background, setBackground] = useState<'theme' | 'transparent'>('theme');
  const [busy, setBusy] = useState(false);
  /** PDF·Excel·SVG: ERD 소유자의 요금제에 따라 막힌다 */
  const canExportFiles = diagram?.diagram.exportFiles !== false;
  const name = safeName(diagram?.diagram.name ?? '로컬 ERD');

  // 내용이 바뀌면 다시 만든다(snap이 바뀌는 시점)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const data = useMemo(() => toPlain(session.doc), [session, snap]);
  const entityIds = onlySelected ? selected : undefined;
  const text = useMemo(() => {
    if (tab === 'sql') {
      return exportDdl(data, { dialect, ...opts, ...(entityIds ? { entityIds } : {}) });
    }
    if (tab === 'ts') return exportTypeScript(data, entityIds ? { entityIds } : {});
    return '';
  }, [tab, data, dialect, opts, entityIds]);

  /** 체험용 편집기면 안내만 하고 만들지 않는다 */
  const noExport = () => trialNoExport(session);

  /** 요금제로 막힌 형식이면 만들지 않고 안내 창을 띄운다 */
  const limited = () => {
    if (noExport()) return true;
    if (canExportFiles) return false;
    showLimit({
      message: '이 ERD의 요금제에서는 SVG·PDF·Excel로 내보낼 수 없습니다.',
      plan: 'FREE',
      limit: 'exportFiles',
      mine: diagram?.diagram.role === 'OWNER',
    });
    return true;
  };

  const run = async (message: string, fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await withBusy(message, fn);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const image = (format: 'png' | 'svg' | 'pdf') =>
    run(`${format.toUpperCase()} 만드는 중…`, async () => {
      // PDF는 투명 배경이 의미가 없어 항상 테마 배경
      const bg =
        background === 'theme' || format === 'pdf'
          ? getComputedStyle(document.querySelector('.editor')!)
              .getPropertyValue('--canvas-bg')
              .trim() || '#ffffff'
          : null;
      // 선택 테두리가 이미지에 들어가지 않게 잠시 선택을 푼다
      const prev = useUi.getState().selection;
      set({ selection: EMPTY_SELECTION });
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      try {
        const bounds = rf.getNodesBounds(rf.getNodes());
        const file =
          format === 'pdf'
            ? await pngToPdf(await exportImage(bounds, 'png', bg))
            : await exportImage(bounds, format, bg);
        download(`${name}.${format}`, file);
      } finally {
        set({ selection: prev });
      }
    });

  return (
    <SidePanel title="내보내기" wide>
      {session.trial && (
        <p className="hint">
          체험용 편집기에서는 SQL을 미리 볼 수만 있습니다. 로그인하면 복사하고 파일로 저장할 수
          있습니다. 여기서 그린 내용은 파일 탭의 스냅샷 JSON으로 저장해 내 ERD로 옮길 수 있습니다.
        </p>
      )}
      <div className="segmented small panel-tabs" role="tablist" aria-label="내보내기 형식">
        {(
          [
            ['sql', 'SQL'],
            ['ts', 'TypeScript'],
            ['file', '파일'],
          ] as const
        ).map(([k, label]) => (
          <label key={k}>
            <input type="radio" name="export-tab" checked={tab === k} onChange={() => setTab(k)} />
            {label}
          </label>
        ))}
      </div>

      {tab !== 'file' && (
        <>
          {tab === 'sql' && (
            <>
              <label className="field">
                <span className="label">데이터베이스</span>
                <select
                  className="input"
                  value={dialect}
                  onChange={(e) => setDialect(e.target.value as Dialect)}
                >
                  {DIALECTS.map((d) => (
                    <option key={d} value={d}>
                      {DIALECT_LABELS[d]}
                    </option>
                  ))}
                </select>
              </label>
              <div className="check-list">
                {OPTIONS.map(([k, label]) => (
                  <label key={k} className="check">
                    <input
                      type="checkbox"
                      checked={opts[k]}
                      onChange={(e) => setOpts((o) => ({ ...o, [k]: e.target.checked }))}
                    />
                    {label}
                  </label>
                ))}
              </div>
            </>
          )}
          <label className="check">
            <input
              type="checkbox"
              checked={onlySelected}
              onChange={(e) => setOnlySelected(e.target.checked)}
            />
            선택한 엔티티만 ({selected.length}개)
          </label>
          <textarea
            className="textarea code-preview"
            readOnly
            value={text}
            onCopy={(e) => {
              if (noExport()) e.preventDefault();
            }}
            aria-label={tab === 'sql' ? 'SQL 미리보기' : 'TypeScript 미리보기'}
            spellCheck={false}
          />
          <div className="panel-actions">
            <button
              type="button"
              className="btn"
              onClick={() => {
                if (noExport()) return;
                void copyText(text).then((ok) =>
                  toast(ok ? '복사했습니다.' : '복사하지 못했습니다.', ok ? {} : { tone: 'error' }),
                );
              }}
            >
              <Copy size={15} /> 복사
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                if (!noExport()) download(`${name}.${tab === 'sql' ? 'sql' : 'ts'}`, text);
              }}
            >
              <Download size={15} /> 다운로드
            </button>
          </div>
        </>
      )}

      {tab === 'file' && (
        <>
          <section className="insp-section">
            <h3>이미지</h3>
            <div className="segmented small" role="radiogroup" aria-label="배경">
              {(
                [
                  ['theme', '테마 배경'],
                  ['transparent', '투명 배경'],
                ] as const
              ).map(([k, label]) => (
                <label key={k}>
                  <input
                    type="radio"
                    name="export-bg"
                    checked={background === k}
                    onChange={() => setBackground(k)}
                  />
                  {label}
                </label>
              ))}
            </div>
            <div className="panel-actions">
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={() => void (noExport() || image('png'))}
              >
                <FileImage size={15} /> PNG
              </button>
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={() => void (limited() || image('svg'))}
              >
                <FileImage size={15} /> SVG
              </button>
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={() => void (limited() || image('pdf'))}
              >
                <FileText size={15} /> PDF
              </button>
            </div>
          </section>
          <section className="insp-section">
            <h3>문서</h3>
            <div className="panel-actions">
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={() =>
                  void (
                    limited() ||
                    run('Excel 정의서 만드는 중…', async () =>
                      download(`${name}.xlsx`, await exportExcel(data)),
                    )
                  )
                }
              >
                <FileSpreadsheet size={15} /> Excel 정의서
              </button>
              <button
                type="button"
                className="btn"
                onClick={() =>
                  download(
                    `${name}-snapshot.json`,
                    JSON.stringify(
                      snapshotFile(session.doc, diagram?.diagram.name ?? '로컬 ERD'),
                      null,
                      2,
                    ),
                    'application/json',
                  )
                }
              >
                <FileJson size={15} /> 스냅샷 JSON
              </button>
            </div>
            {!canExportFiles && (
              <p className="hint">이 ERD의 요금제에서는 SVG·PDF·Excel로 내보낼 수 없습니다.</p>
            )}
            <p className="hint">스냅샷 JSON은 가져오기 패널에서 다시 불러올 수 있습니다.</p>
          </section>
          <section className="insp-section">
            <h3>다이어그램 도구</h3>
            <div className="panel-actions">
              {DIAGRAM_FORMATS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  className="btn"
                  onClick={() =>
                    noExport() ||
                    download(
                      `${name}${f.id === 'dot-pos' ? '-positioned' : f.id === 'erwin' ? '-erwin' : ''}.${f.ext}`,
                      f.write(data),
                    )
                  }
                >
                  <Network size={15} /> {f.label} (.{f.ext})
                </button>
              ))}
              <button
                type="button"
                className="btn"
                onClick={() =>
                  void (
                    noExport() ||
                    run('erwin 파일 만드는 중…', async () => {
                      const { exportErwinBinary } = await import('@erdhub/sql/erwin-binary');
                      const bytes = await exportErwinBinary(data);
                      download(
                        `${name}.erwin`,
                        new Blob([bytes], { type: 'application/octet-stream' }),
                      );
                    })
                  )
                }
              >
                <Network size={15} /> erwin (.erwin)
              </button>
            </div>
            <p className="hint">
              엔티티·컬럼·관계를 내보냅니다(메모·도형 제외). 위치 포함 Graphviz는 지금 배치 그대로
              neato로 그립니다. IDEA .uml은 테이블 위치와 관계만 담습니다. erwin XML은 erwin Data
              Modeler의 XML 가져오기로, .erwin은 erwin에서 바로 엽니다.
            </p>
          </section>
        </>
      )}
    </SidePanel>
  );
}
