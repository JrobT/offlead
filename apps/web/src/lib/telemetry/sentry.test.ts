// Review S9: the native Android Sentry SDK sends Java crashes, ANRs and its own breadcrumbs
// without the page's scrubber, so on the phone only the JS SDK runs (privacy audit PRIV-01).
import { afterEach, describe, expect, it, vi } from 'vitest';

const platform = vi.hoisted(() => ({ native: true }));
const capacitorInit = vi.hoisted(() => vi.fn());
const reactInit = vi.hoisted(() => vi.fn());
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => platform.native },
}));
vi.mock('@sentry/capacitor', () => ({ init: capacitorInit }));
vi.mock('@sentry/react', () => ({ init: reactInit }));

afterEach(() => {
  vi.resetModules();
  capacitorInit.mockClear();
  reactInit.mockClear();
});

const dsn = 'https://key@o0.ingest.sentry.io/1';

describe('initSentry', () => {
  it('S9: on Android, starts @sentry/capacitor with the native SDK off, so every event is scrubbed', async () => {
    platform.native = true;
    const { initSentry } = await import('./sentry');
    expect(await initSentry({ dsn })).toBe(true);
    expect(capacitorInit).toHaveBeenCalledOnce();
    const options = capacitorInit.mock.calls[0]![0] as Record<string, unknown>;
    expect(options.enableNative).toBe(false);
    expect(options.beforeSend).toEqual(expect.any(Function));
    expect(reactInit).not.toHaveBeenCalled();
  });

  it('starts @sentry/react on the web', async () => {
    platform.native = false;
    const { initSentry } = await import('./sentry');
    expect(await initSentry({ dsn })).toBe(true);
    expect(reactInit).toHaveBeenCalledOnce();
    expect(capacitorInit).not.toHaveBeenCalled();
  });
});
