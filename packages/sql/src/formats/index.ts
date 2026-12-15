import type { DiagramData } from '@erdhub/domain';
import type { ImportResult } from '../import-ddl.js';
import { exportDot, importDot } from './dot.js';
import { exportDrawio, importDrawio } from './drawio.js';
import { exportErwin, importErwin } from './erwin.js';
import { exportGraphml, importGraphml } from './graphml.js';
import { exportIdeaUml, importIdeaUml } from './idea.js';
import { exportMermaid, importMermaid } from './mermaid.js';
import { exportPlantUml, importPlantUml } from './plantuml.js';

export type DiagramFormatId =
  'graphml' | 'drawio' | 'dot' | 'dot-pos' | 'mermaid' | 'plantuml' | 'idea' | 'erwin';

export interface DiagramFormat {
  id: DiagramFormatId;
  label: string;
  /** 내보낼 파일 확장자 */
  ext: string;
  /** 파일 선택 창에서 받을 확장자 */
  accept: string;
  /** 같은 물리명의 엔티티가 이미 있으면 그 위치를 파일의 위치로 옮긴다(위치만 담는 형식) */
  layoutOnly?: boolean;
  write(data: DiagramData): string;
  read(text: string): Promise<ImportResult>;
}

export const DIAGRAM_FORMATS: DiagramFormat[] = [
  {
    id: 'graphml',
    label: 'yEd',
    ext: 'graphml',
    accept: '.graphml,.xml',
    write: exportGraphml,
    read: async (t) => importGraphml(t),
  },
  {
    id: 'drawio',
    label: 'draw.io (JGraph)',
    ext: 'drawio',
    accept: '.drawio,.xml',
    write: exportDrawio,
    read: importDrawio,
  },
  {
    id: 'dot',
    label: 'Graphviz',
    ext: 'dot',
    accept: '.dot,.gv',
    write: (d) => exportDot(d, false),
    read: async (t) => importDot(t),
  },
  {
    id: 'dot-pos',
    label: 'Graphviz(위치 포함)',
    ext: 'dot',
    accept: '.dot,.gv',
    write: (d) => exportDot(d, true),
    read: async (t) => importDot(t),
  },
  {
    id: 'mermaid',
    label: 'Mermaid',
    ext: 'md',
    accept: '.md,.mmd,.mermaid,.txt',
    write: exportMermaid,
    read: async (t) => importMermaid(t),
  },
  {
    id: 'plantuml',
    label: 'PlantUML',
    ext: 'puml',
    accept: '.puml,.plantuml,.pu,.iuml,.txt',
    write: exportPlantUml,
    read: async (t) => importPlantUml(t),
  },
  {
    id: 'idea',
    label: 'IntelliJ IDEA',
    ext: 'uml',
    accept: '.uml',
    layoutOnly: true,
    write: exportIdeaUml,
    read: async (t) => importIdeaUml(t),
  },
  {
    // erwin Data Modeler의 XML 저장 형식(네이티브 .erwin은 비공개 바이너리)
    id: 'erwin',
    label: 'erwin XML',
    ext: 'xml',
    accept: '.xml',
    write: exportErwin,
    read: async (t) => importErwin(t),
  },
];

/** 파일 이름·내용으로 형식을 고른다 */
export function detectFormat(fileName: string, text: string): DiagramFormatId | null {
  const ext = fileName.toLowerCase().split('.').pop() ?? '';
  const head = text.slice(0, 2000);
  if (/<ERwin\d*[\s>]/.test(head)) return 'erwin';
  if (ext === 'graphml' || /<graphml[\s>]/.test(head)) return 'graphml';
  if (ext === 'drawio' || /<mxfile[\s>]|<mxGraphModel[\s>]/.test(head)) return 'drawio';
  if (ext === 'uml' || /<Diagram>/.test(head)) return 'idea';
  if (ext === 'dot' || ext === 'gv' || /^\s*(strict\s+)?(di)?graph\b/im.test(head))
    return /\bpos\s*=/.test(text) ? 'dot-pos' : 'dot';
  if (/@startuml/.test(head) || ['puml', 'plantuml', 'pu', 'iuml'].includes(ext)) return 'plantuml';
  if (/\berDiagram\b/.test(head) || ['md', 'mmd', 'mermaid'].includes(ext)) return 'mermaid';
  return null;
}

export { parseColumnLine } from './common.js';
