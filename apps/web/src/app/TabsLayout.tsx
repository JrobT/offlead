import { LazyOutlet } from './LazyOutlet';
import { TabBar } from './TabBar';

/**
 * The shell around Walk, Walks and Stats: the screen scrolls inside <main>,
 * the tab bar stays at the bottom of the viewport, and the page background
 * runs under both system bars (edge-to-edge on Android).
 */
export function TabsLayout() {
  return (
    <div className="flex h-dvh flex-col bg-bg text-text">
      {/* The status-bar inset: content scrolls below it, not under the clock. */}
      <div aria-hidden="true" className="h-[var(--ol-inset-top)] shrink-0" />
      {/* relative: absolutely placed descendants (sr-only text, live regions) belong to this
          scroller; without it they sat on the page and made the page itself scroll, so a swipe
          past the end slid the whole screen up over blank space. */}
      <main className="relative min-h-0 flex-1 overflow-y-auto">
        {/* Walks and Stats are lazy chunks: the tab bar stays while one arrives. */}
        <LazyOutlet />
      </main>
      <TabBar />
    </div>
  );
}
