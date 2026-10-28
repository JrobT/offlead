// Stale-chunk recovery. After a deploy the old hashed chunks are gone and Pages'
// SPA fallback answers their URLs with index.html (text/html), so the browser
// refuses the module. One reload fetches the new index.html. Three guards:
// never twice in a minute (no loop), never while a walk is recording (a banner
// instead), never in the Android app (its assets are bundled, nothing can go stale).
import { WALKING_PATH } from '../features/walking/paths';

export const RELOAD_KEY = 'offlead:chunk-reload-at';
/** A second failure inside this window means the reload didn't help: stop reloading. */
export const RELOAD_WINDOW_MS = 60_000;

/** What `handleStaleChunk` did: reloaded, left it to the banner, or can't act (the caller shows its error state). */
export type StaleOutcome = 'reloading' | 'banner' | 'blocked' | 'ignored';

export interface StaleDeps {
  now: () => number;
  storage: Pick<Storage, 'getItem' | 'setItem'> | null;
  reload: () => void;
  isNative: () => boolean;
  isRecording: () => boolean;
}

const PATTERNS = [
  /failed to fetch dynamically imported module/i,
  /error loading dynamically imported module/i,
  /importing a module script failed/i,
  /failed to load module script/i,
  /unable to preload css/i,
];

/** True for the errors a missing chunk produces in Chromium, Firefox and Safari, and Vite's preload failure. */
export function isChunkError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return error.name === 'ChunkLoadError' || PATTERNS.some((p) => p.test(error.message));
}

function defaultStorage(): StaleDeps['storage'] {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

const defaultDeps = (): StaleDeps => ({
  now: () => Date.now(),
  storage: defaultStorage(),
  reload: () => window.location.reload(),
  isNative: () =>
    Boolean(
      (
        window as { Capacitor?: { isNativePlatform?: () => boolean } }
      ).Capacitor?.isNativePlatform?.(),
    ),
  // Recording only happens on the walking screen: leaving it stops the recording.
  isRecording: () => window.location.pathname === WALKING_PATH,
});

let reloading = false;
let bannerShown = false;
const listeners = new Set<() => void>();

/** For `useSyncExternalStore`: whether the "Offlead was updated" banner is up. */
export const staleBanner = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
  get: () => bannerShown,
};

function showBanner() {
  if (bannerShown) return;
  bannerShown = true;
  for (const listener of [...listeners]) listener();
}

/** Test hook: forget the module's in-memory state. */
export function resetStaleChunkState(): void {
  reloading = false;
  bannerShown = false;
  for (const listener of [...listeners]) listener();
}

/** A reload is allowed once per window; without sessionStorage it can't be guarded, so it isn't. */
function claimReload(deps: StaleDeps): boolean {
  const { storage } = deps;
  if (!storage) return false;
  try {
    const last = Number(storage.getItem(RELOAD_KEY));
    const now = deps.now();
    if (Number.isFinite(last) && last > 0 && now - last < RELOAD_WINDOW_MS) return false;
    storage.setItem(RELOAD_KEY, String(now));
    return true;
  } catch {
    return false;
  }
}

/** Reacts to one failed chunk load. Safe to call repeatedly for the same failure. */
export function handleStaleChunk(deps: StaleDeps = defaultDeps()): StaleOutcome {
  if (deps.isNative()) return 'ignored';
  if (reloading) return 'reloading';
  if (deps.isRecording()) {
    showBanner();
    return 'banner';
  }
  if (!claimReload(deps)) return 'blocked';
  reloading = true;
  deps.reload();
  return 'reloading';
}

/**
 * Wraps a lazy route's `import()`. A missing chunk reloads the page (the promise
 * then never settles, so no error flashes while it goes); otherwise the error
 * goes on to the route's error boundary.
 */
export function guardImport<T>(load: () => Promise<T>): Promise<T> {
  return load().catch((error: unknown) => {
    if (isChunkError(error) && handleStaleChunk() === 'reloading') {
      return new Promise<T>(() => undefined);
    }
    throw error;
  });
}

/** Vite fires `vite:preloadError` when a dynamic import's chunk or CSS fails to load. Call once at start-up. */
export function installStaleChunkHandler(): void {
  window.addEventListener('vite:preloadError', (event) => {
    // Only swallow the error when the page is reloading; otherwise let it reach an error boundary.
    if (handleStaleChunk() === 'reloading') event.preventDefault();
  });
}
