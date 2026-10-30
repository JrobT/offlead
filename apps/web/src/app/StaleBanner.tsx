import { useSyncExternalStore } from 'react';
import { strings } from '../strings';
import { staleBanner } from './staleChunk';

/** A calm strip shown instead of reloading under a walker who is recording. */
export function StaleBanner() {
  const shown = useSyncExternalStore(staleBanner.subscribe, staleBanner.get, () => false);
  if (!shown) return null;
  return (
    <div
      role="status"
      className="fixed inset-x-0 bottom-0 z-50 flex justify-center px-space-3 pb-[max(var(--ol-space-3),var(--ol-inset-bottom))]"
    >
      <button
        type="button"
        onClick={() => window.location.reload()}
        className="ol-press min-h-11 rounded-md border border-border-strong bg-surface px-space-3 py-space-2 text-body text-text shadow-sheet"
      >
        {strings.updated.banner}
      </button>
    </div>
  );
}
