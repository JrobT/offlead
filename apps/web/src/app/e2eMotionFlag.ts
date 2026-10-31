// The e2e fast-motion flag (app/e2eMotion.ts), with no imports, so the Playwright config and specs
// can read it without loading the app, and the router and the map can check it cheaply.

/** The localStorage key and value the e2e config sets. Outside `offlead.`, so "Delete all data"
 * (which clears `offlead.*`) keeps it for the rest of the test. */
export const E2E_MOTION_KEY = 'offlead-e2e-motion';
export const E2E_MOTION_FAST = 'fast';

/** On `<html>` while fast motion is on. Never `data-motion`: that is the settled convention's. */
export const E2E_MOTION_ATTRIBUTE = 'data-e2e-motion';

/**
 * True while the e2e suite's fast motion is on. Callers guard it with `import.meta.env.DEV`, so a
 * production build drops the check (and never has the attribute).
 */
export function fastMotionOn(): boolean {
  return (
    typeof document !== 'undefined' && document.documentElement.hasAttribute(E2E_MOTION_ATTRIBUTE)
  );
}
