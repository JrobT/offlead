// Crash reports (SPEC §12): Sentry, off unless `VITE_SENTRY_DSN` is set at
// build time. With no DSN nothing is imported, initialised or sent: the SDKs
// live in a lazy chunk that is never requested. With one, every event and
// breadcrumb goes through `scrubEvent` before it leaves the device.
//
// On a phone (Capacitor) `@sentry/capacitor` adds native crash capture; on the
// web `@sentry/react` runs. Only one of them is ever initialised.
import { keepBreadcrumb, scrubEvent } from './scrub';

export interface SentryConfig {
  dsn: string | undefined;
  release?: string | undefined;
  environment?: string | undefined;
}

/** True when a DSN is configured. A blank or whitespace DSN counts as none. */
export function sentryEnabled(dsn: string | undefined): dsn is string {
  return typeof dsn === 'string' && dsn.trim() !== '';
}

/**
 * Options shared by web and native. Privacy first: no default PII, no
 * performance tracing, no session replay, no sampling of anything but errors.
 */
export function sentryOptions(config: SentryConfig & { dsn: string }) {
  return {
    dsn: config.dsn.trim(),
    ...(config.release ? { release: config.release } : {}),
    environment: config.environment ?? 'production',
    sendDefaultPii: false,
    tracesSampleRate: 0,
    attachStacktrace: true,
    // Session Replay records the screen (the map shows where the walker is): never on.
    replaysSessionSampleRate: 0,
    replaysOnErrorSampleRate: 0,
    // @sentry/capacitor: a screenshot or view hierarchy would show the map round home.
    attachScreenshot: false,
    attachViewHierarchy: false,
    beforeSend: <T extends object>(event: T): T => scrubEvent(event),
    beforeBreadcrumb: <T extends object>(breadcrumb: T): T | null =>
      keepBreadcrumb(breadcrumb) ? scrubEvent(breadcrumb) : null,
  };
}

let started = false;

/** Starts Sentry when `VITE_SENTRY_DSN` is set; otherwise does nothing at all. */
export async function initSentry(
  config: SentryConfig = {
    dsn: import.meta.env.VITE_SENTRY_DSN as string | undefined,
    release: import.meta.env.VITE_SENTRY_RELEASE as string | undefined,
    environment: import.meta.env.MODE,
  },
): Promise<boolean> {
  if (started || !sentryEnabled(config.dsn)) return false;
  started = true;
  const options = sentryOptions({ ...config, dsn: config.dsn });
  try {
    const { Capacitor } = await import('@capacitor/core');
    if (Capacitor.isNativePlatform()) {
      // Alone, on purpose: @sentry/capacitor 4.4 is built on Sentry JS 10.69 and its
      // sibling init (react's) would be 11.9, two majors in one client.
      (await import('@sentry/capacitor')).init(options);
    } else {
      (await import('@sentry/react')).init(options);
    }
    return true;
  } catch (error) {
    // Crash reporting must never stop the app from starting.
    started = false;
    console.warn('[sentry] not started', error instanceof Error ? error.name : '?');
    return false;
  }
}
