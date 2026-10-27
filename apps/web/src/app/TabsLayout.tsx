import { Outlet } from 'react-router';
import { TabBar } from './TabBar';

/**
 * The shell around Walk, Walks and Stats: the screen scrolls inside <main>
 * and the tab bar stays at the bottom of the viewport.
 */
export function TabsLayout() {
  return (
    <div className="flex h-dvh flex-col bg-bg text-text">
      <main className="min-h-0 flex-1 overflow-y-auto">
        <Outlet />
      </main>
      <TabBar />
    </div>
  );
}
