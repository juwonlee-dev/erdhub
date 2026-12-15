import { ChatPanel } from './ChatPanel';
import { CommentsPanel } from './CommentsPanel';
import { DomainPanel } from './DomainPanel';
import { EntityListPanel } from './EntityListPanel';
import { ExportPanel } from './ExportPanel';
import { HistoryPanel } from './HistoryPanel';
import { ImportPanel } from './ImportPanel';
import { LayoutPanel } from './LayoutPanel';
import { SnapshotPanel } from './SnapshotPanel';
import type { Panel } from './ui';

export function PanelView({ panel }: { panel: Panel }) {
  switch (panel) {
    case 'export':
      return <ExportPanel />;
    case 'import':
      return <ImportPanel />;
    case 'domains':
      return <DomainPanel />;
    case 'entities':
      return <EntityListPanel />;
    case 'layout':
      return <LayoutPanel />;
    case 'history':
      return <HistoryPanel />;
    case 'snapshots':
      return <SnapshotPanel />;
    case 'comments':
      return <CommentsPanel />;
    case 'chat':
      return <ChatPanel />;
  }
}
