import { Loader } from 'lucide-react';
import { useUi } from './ui';

export function BusyOverlay() {
  const busy = useUi((s) => s.busy);
  if (!busy) return null;
  return (
    <div className="busy-overlay" role="status" aria-live="polite">
      <div className="busy-box">
        <Loader size={18} className="spin" />
        {busy}
      </div>
    </div>
  );
}
