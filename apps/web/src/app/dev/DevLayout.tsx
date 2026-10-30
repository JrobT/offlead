import { Outlet } from 'react-router';

/**
 * The inset layout for every `/dev/*` page, like the tab shell's: the page
 * background runs under both system bars, and the content scrolls between the
 * status-bar inset and the navigation-bar inset (edge-to-edge on Android).
 * Dev pages size themselves to this box (`h-full`, `min-h-full`), not to the
 * viewport.
 */
export function DevLayout() {
  return (
    <div className="flex h-dvh flex-col bg-bg pt-[var(--ol-inset-top)] pb-[var(--ol-inset-bottom)] text-text">
      <main className="relative min-h-0 flex-1 overflow-y-auto">
        <Outlet />
      </main>
    </div>
  );
}
