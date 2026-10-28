import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { MotionConfig } from 'motion/react';
import { App } from './app/App';
import { purgeStaleLoopsOnStart } from './lib/db/loops';
import { syncThemeChrome } from './lib/platform/themeChrome';
import { initSettings, readStoredTheme } from './lib/settings';
import { initSentry } from './lib/telemetry/sentry';
import { startTelemetry } from './lib/telemetry';
import './styles/global.css';

// Global providers live here (lesson T06). Routing is in app/routes.tsx; dev
// pages (/dev/ui, /dev/record, ...) are discovered from src/dev by the registry.
const root = document.getElementById('root');
if (!root) throw new Error('Missing #root');

// Loads or creates the settings row, reconciles the theme, asks for persistent
// storage, then purges loops nobody walked or saved (7 days, SPEC §11). The screens don't wait for it: the theme was already applied by the
// inline script in index.html.
void initSettings().then(purgeStaleLoopsOnStart);
// Anonymous counters (F15), and crash reports only when VITE_SENTRY_DSN is set.
startTelemetry();
void initSentry();
// The Android bars' icon colours follow the theme from the first frame too.
syncThemeChrome(readStoredTheme());

createRoot(root).render(
  <StrictMode>
    <MotionConfig reducedMotion="user">
      <App />
    </MotionConfig>
  </StrictMode>,
);
