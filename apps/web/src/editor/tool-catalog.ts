import type { ConnectorPreset, ShapeType } from '@erdhub/domain';

/** 도구 막대 묶음별 항목(도형 또는 연결선) */
export type ToolItem =
  | { kind: 'shape'; shape: ShapeType; variant?: string; label?: string }
  | { kind: 'connector'; preset: ConnectorPreset };

export const TOOL_GROUPS: { key: string; label: string; items: ToolItem[] }[] = [
  {
    key: 'shapes',
    label: '도형',
    items: [
      ...(
        [
          'rect',
          'roundRect',
          'ellipse',
          'diamond',
          'text',
          'cloud',
          'cube',
          'blockArrow',
          'callout',
          'star',
          'pentagon',
          'trapezoid',
          'bracket',
          'brace',
          'folder',
          'serverRack',
          'frame',
          'note',
        ] as ShapeType[]
      ).map((shape) => ({ kind: 'shape' as const, shape })),
      { kind: 'connector', preset: 'arrow' },
      { kind: 'connector', preset: 'elbow' },
      { kind: 'connector', preset: 'line' },
    ],
  },
  {
    key: 'sequence',
    label: '시퀀스',
    items: [
      { kind: 'shape', shape: 'lifeline' },
      { kind: 'shape', shape: 'lifeline', variant: 'actor', label: '액터 생명선' },
      { kind: 'shape', shape: 'lifeline', variant: 'database', label: 'DB 생명선' },
      { kind: 'shape', shape: 'activation' },
      { kind: 'connector', preset: 'message' },
      { kind: 'connector', preset: 'reply' },
      { kind: 'shape', shape: 'fragment', variant: 'alt', label: 'alt (조건)' },
      { kind: 'shape', shape: 'fragment', variant: 'opt', label: 'opt (선택)' },
      { kind: 'shape', shape: 'fragment', variant: 'loop', label: 'loop (반복)' },
      { kind: 'shape', shape: 'fragment', variant: 'par', label: 'par (병렬)' },
      { kind: 'shape', shape: 'else' },
      { kind: 'shape', shape: 'ref' },
      { kind: 'shape', shape: 'divider' },
      { kind: 'shape', shape: 'note' },
      { kind: 'shape', shape: 'abox' },
    ],
  },
  {
    key: 'flow',
    label: '플로우차트',
    items: [
      ...(
        [
          'terminator',
          'process',
          'decision',
          'parallelogram',
          'document',
          'subprocess',
          'cylinder',
          'hexagon',
          'manualInput',
          'swimlane',
        ] as ShapeType[]
      ).map((shape) => ({ kind: 'shape' as const, shape })),
      { kind: 'connector', preset: 'elbow' },
      { kind: 'connector', preset: 'arrow' },
    ],
  },
  {
    key: 'uml',
    label: 'UML',
    items: [
      ...(
        [
          'umlClass',
          'umlInterface',
          'umlPackage',
          'umlComponent',
          'umlActor',
          'umlUseCase',
          'umlState',
          'umlInitial',
          'umlFinal',
          'umlNote',
        ] as ShapeType[]
      ).map((shape) => ({ kind: 'shape' as const, shape })),
      ...(
        ['inherit', 'realize', 'assoc', 'aggregate', 'compose', 'depend'] as ConnectorPreset[]
      ).map((preset) => ({ kind: 'connector' as const, preset })),
    ],
  },
];
