import { Panel, useReactFlow, useViewport } from '@xyflow/react';
import { Grid3x3, Map as MapIcon, Maximize, Minus, Plus } from 'lucide-react';
import { savePref, useUi } from './ui';

export function ZoomControls() {
  const rf = useReactFlow();
  const { zoom } = useViewport();
  const showGrid = useUi((s) => s.showGrid);
  const showMinimap = useUi((s) => s.showMinimap);
  const set = useUi((s) => s.set);
  return (
    <Panel position="bottom-left" className="zoom-controls">
      <button
        type="button"
        title="축소 (Ctrl -)"
        aria-label="축소"
        onClick={() => rf.zoomOut({ duration: 150 })}
      >
        <Minus size={16} />
      </button>
      <button
        type="button"
        className="zoom-value"
        title="100% (Shift+0)"
        onClick={() => rf.zoomTo(1, { duration: 150 })}
      >
        {Math.round(zoom * 100)}%
      </button>
      <button
        type="button"
        title="확대 (Ctrl +)"
        aria-label="확대"
        onClick={() => rf.zoomIn({ duration: 150 })}
      >
        <Plus size={16} />
      </button>
      <span className="sep" />
      <button
        type="button"
        title="화면에 맞추기 (Shift+1)"
        aria-label="화면에 맞추기"
        onClick={() => rf.fitView({ padding: '7%', maxZoom: 1, duration: 200 })}
      >
        <Maximize size={16} />
      </button>
      <button
        type="button"
        className={showGrid ? 'on' : ''}
        title="그리드"
        aria-label="그리드"
        aria-pressed={showGrid}
        onClick={() => {
          savePref('grid', !showGrid);
          set({ showGrid: !showGrid });
        }}
      >
        <Grid3x3 size={16} />
      </button>
      <button
        type="button"
        className={`hide-mobile${showMinimap ? ' on' : ''}`}
        title="미니맵"
        aria-label="미니맵"
        aria-pressed={showMinimap}
        onClick={() => {
          savePref('minimap', !showMinimap);
          set({ showMinimap: !showMinimap });
        }}
      >
        <MapIcon size={16} />
      </button>
    </Panel>
  );
}
