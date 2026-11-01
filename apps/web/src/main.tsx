// First, on purpose: it takes a loop link's fragment out of the address before anything reads it.
import './features/share/sharedLoopBoot';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { MotionConfig } from 'motion/react';
import { App } from './app/App';
import { preloadScreens } from './app/routes';
import { openIntroOnFirstVisit } from './features/walk/intro';
import { installStaleChunkHandler } from './app/staleChunk';
import { installE2eMotion } from './app/e2eMotion';
import { purgeStaleLoopsOnStart } from './lib/db/loops';
import { syncThemeChrome } from './lib/platform/themeChrome';
import { initEntitlement } from './lib/entitlement';
import { initAppLinks } from './features/share/appLinks';
import { initSettings, readStoredTheme } from './lib/settings';
import { setUsageCounts, startTelemetry } from './lib/telemetry';
import './styles/global.css';

// Global providers live here (lesson T06). Routing is in app/routes.tsx; dev
// pages (/dev/ui, /dev/record, ...) are discovered from src/dev by the registry.
// A deploy removes old chunks: reload once to pick up the new index.html (staleChunk.ts).
installStaleChunkHandler();
const root = document.getElementById('root');
if (!root) throw new Error('Missing #root');

// Loads or creates the settings row, reconciles the theme, asks for persistent
// storage, then purges loops nobody walked or saved (7 days, SPEC §11). The screens don't wait for it: the theme was already applied by the
// inline script in index.html.
void initSettings().then(async (settings) => {
  // Dexie is the source of truth for the usage-counts choice; the mirror only covers the first event.
  // An unreadable database gives no answer (undefined): then the mirror stays as it is.
  if (settings.shareUsageCounts !== undefined) setUsageCounts(settings.shareUsageCounts);
  await purgeStaleLoopsOnStart();
});
// Plain anonymous counters (F15). There are no crash reports (decision 67).
startTelemetry();
// Offlead Unlock: reads the cached answer at once and asks Google Play (or the fake) in the background.
initEntitlement();
// App Links: handles loop links that arrive while the app is running (Capacitor `appUrlOpen`
// listener) and cold-start links (`App.getLaunchUrl()`). Only runs on the Android app.
initAppLinks();
// The Android bars' icon colours follow the theme from the first frame too.
syncThemeChrome(readStoredTheme());
// The e2e suite's fast motion (app/e2eMotion.ts): dev builds only, and only with its flag set.
if (import.meta.env.DEV) installE2eMotion();
// A first visit opens on the intro (SPEC J1 step 1), before the router reads the address.
openIntroOnFirstVisit();

createRoot(root).render(
  <StrictMode>
    <MotionConfig reducedMotion="user">
      <App />
    </MotionConfig>
  </StrictMode>,
);
// After the first screen: warm the chunks a walker opens next (not part of the first load).
preloadScreens();
