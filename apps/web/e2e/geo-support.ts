// A controllable `navigator.geolocation` for the walking e2e tests, so a walk
// is a stream the test feeds, on Playwright's fake clock.
//
// Why not `context.setGeolocation`: Chromium stamps those positions with its
// own (real) clock, which the fake clock doesn't move, so a 12-minute walk
// would take 12 real minutes and the page would see every fix as stale.
// Here a fix carries the time the test gave it, and `play` hands the page each
// fix once the page's own clock (the fake one) reaches that time.
import type { Page } from '@playwright/test';

export interface Fix {
  lat: number;
  lng: number;
  /** Epoch milliseconds, on the page's (fake) clock. */
  t: number;
  accuracy: number;
}

export interface FakeGeo {
  /** The position `getCurrentPosition` answers with (a phone's last known fix). */
  set(fix: Fix): void;
  /** Delivers one fix to every watcher now. */
  emit(fix: Fix): void;
  /** Queues fixes; each is delivered when the page's clock reaches its time. */
  play(fixes: Fix[]): void;
  pending(): number;
  watchers(): number;
  /** From now on, location requests fail with PERMISSION_DENIED. */
  deny(denied?: boolean): void;
}

declare global {
  interface Window {
    __geo: FakeGeo;
  }
}

export async function installFakeGeolocation(page: Page): Promise<void> {
  await page.addInitScript(() => {
    type Pos = {
      coords: Record<string, unknown>;
      timestamp: number;
    };
    const watchers = new Map<number, { ok: (p: Pos) => void; err?: (e: unknown) => void }>();
    let nextId = 0;
    let last: Fix | undefined;
    let queue: Fix[] = [];
    let timer: ReturnType<typeof setInterval> | undefined;
    let denied = false;
    const position = (f: Fix): Pos => ({
      coords: {
        latitude: f.lat,
        longitude: f.lng,
        accuracy: f.accuracy,
        altitude: null,
        altitudeAccuracy: null,
        heading: null,
        speed: null,
      },
      timestamp: f.t,
    });
    const failure = (code: number) => ({
      code,
      message: code === 1 ? 'User denied Geolocation' : 'Position unavailable',
      PERMISSION_DENIED: 1,
      POSITION_UNAVAILABLE: 2,
      TIMEOUT: 3,
    });
    const emit = (f: Fix) => {
      last = f;
      for (const w of watchers.values()) w.ok(position(f));
    };
    const geolocation = {
      getCurrentPosition(ok: (p: Pos) => void, err?: (e: unknown) => void) {
        if (denied) err?.(failure(1));
        else if (last) ok(position(last));
        else err?.(failure(2));
      },
      watchPosition(ok: (p: Pos) => void, err?: (e: unknown) => void) {
        const id = ++nextId;
        watchers.set(id, { ok, err });
        if (denied) setTimeout(() => err?.(failure(1)), 0);
        return id;
      },
      clearWatch(id: number) {
        watchers.delete(id);
      },
    };
    Object.defineProperty(navigator, 'geolocation', { value: geolocation, configurable: true });
    window.__geo = {
      set: (f) => {
        last = f;
      },
      emit,
      play: (fixes) => {
        queue = [...queue, ...fixes].sort((a, b) => a.t - b.t);
        timer ??= setInterval(() => {
          const now = Date.now();
          while (queue.length && queue[0]!.t <= now) emit(queue.shift()!);
        }, 250);
      },
      pending: () => queue.length,
      watchers: () => watchers.size,
      deny: (value = true) => {
        denied = value;
      },
    };
  });
}
