import { Suspense } from 'react';
import { Outlet } from 'react-router';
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
      <main className="min-h-0 flex-1 overflow-y-auto">
        {/* Walks and Stats are lazy chunks: the tab bar stays while one arrives. */}
        <Suspense fallback={null}>
          <Outlet />
        </Suspense>
      </main>
      <TabBar />
    </div>
  );
}
