export * from './types.js';
export { DomainError, type DomainErrorCode } from './errors.js';
export { DomainOrigin, formatChange, type ChangeMessage } from './origin.js';
export { toPlain, readEntity, readRelation, readDomain, compareColumns } from './doc.js';
export { nameWithNumbering } from './naming.js';
export {
  createEntity,
  updateEntity,
  deleteEntity,
  type CreateEntityInput,
  type EntityPatch,
} from './entity.js';
export {
  addColumn,
  updateColumn,
  setColumnPk,
  deleteColumn,
  moveColumn,
  type ColumnInput,
  type ColumnPatch,
} from './column.js';
export {
  createRelation,
  updateRelation,
  deleteRelation,
  type CreateRelationInput,
  type RelationPatch,
} from './relation.js';
export {
  createDomain,
  updateDomain,
  deleteDomain,
  assignDomainByName,
  findDomainByName,
  type DomainInput,
  type DomainPatch,
} from './domain.js';
export {
  createIndex,
  updateIndex,
  deleteIndex,
  type IndexInput,
  type IndexPatch,
} from './indexes.js';
export { remapIds, loadPlain } from './remap.js';
export { newId, orderKeys } from './internal.js';
export { validate, type Diagnostic, type DiagnosticCode } from './validate.js';
export {
  createMemo,
  updateMemo,
  deleteMemo,
  readMemo,
  readMemos,
  memosOf,
  MEMO_MIN_SIZE,
  memoDefaults,
  type MemoInput,
  type MemoPatch,
} from './memo.js';
export {
  SHAPES,
  SHAPE_TYPES,
  FRAGMENT_KINDS,
  LIFELINE_KINDS,
  isShapeType,
  shapeSpec,
  type ShapeGroup,
  type ShapeSpec,
  type ShapeType,
} from './shapes.js';
export {
  ARROW_STYLES,
  CONNECTOR_PRESETS,
  LINE_STYLES,
  MAX_WAYPOINTS,
  connectorDefaults,
  connectorsOf,
  createConnector,
  deleteConnector,
  readConnector,
  readConnectors,
  updateConnector,
  type ArrowStyle,
  type ConnectorData,
  type ConnectorInput,
  type ConnectorPatch,
  type ConnectorPreset,
  type LineStyle,
} from './connector.js';
export {
  readMeta,
  updateMeta,
  metaOf,
  DEFAULT_META,
  META_ORIGIN,
  VIEW_MODES,
  type DiagramMeta,
  type DisplayOptions,
  type ViewMode,
} from './meta.js';
export {
  moveItems,
  deleteItems,
  copyItems,
  pasteItems,
  type Clipboard,
  type ItemIds,
  type Moves,
} from './items.js';
export { entitiesOf, relationsOf, domainsOf } from './doc.js';
export { typeText, readText, checkText, observeText, type TextTarget } from './text.js';
export { textDiff } from './doc.js';
export {
  snapshotOf,
  estimateSize,
  snapshotFile,
  parseSnapshot,
  mergeData,
  replaceContent,
  importDomains,
  type SnapshotData,
  type SnapshotFile,
  type MergeResult,
} from './snapshot.js';
export { appendLog, readLog, logOf, LOG_ORIGIN, LOG_LIMIT, type LogEntry } from './log.js';
export {
  diffVersions,
  withRemoved,
  countChanges,
  type ChangeKind,
  type VersionDiff,
} from './version-diff.js';
export {
  occupiedBoxes,
  freeOrigin,
  rankAndOrder,
  createSequenceDiagram,
  setSequenceNumbering,
  createFlowchart,
  createClassDiagram,
  FLOW_NODE_TYPES,
  CLASS_RELATIONS,
  MAX_PARTICIPANTS,
  MAX_MESSAGES,
  type Box,
  type SequenceInput,
  type SequenceParticipant,
  type SequenceResult,
  type FlowNodeType,
  type FlowchartInput,
  type FlowchartResult,
  type ClassRelation,
  type ClassDiagramInput,
  type ClassDiagramResult,
} from './generators.js';
