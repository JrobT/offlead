// The walking screen's accessibility structure (T26: B2, S6, M5, M6) against a stand-in recorder:
// what is in the page and in what order, and which live regions say what. Layout at 200% text is
// measured in the browser (e2e/j2-walking.spec.ts); jsdom has no layout.
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { makeLoops } from '../loops/fixtures';
import type { RecorderView } from './WalkRecorder';
import type { RecordingPlan } from './useRecorder';
import { walkingStrings as t } from './walkingStrings';

const state = vi.hoisted(() => ({
  view: null as unknown,
  wakeLock: 'held' as string,
  wayHome: { status: 'idle' } as unknown,
  find: null as unknown as Mock,
  reset: null as unknown as Mock,
}));

vi.mock('./useRecorder', () => ({
  useRecorder: () => ({
    recorder: {
      followLoop: vi.fn(),
      followWayHome: vi.fn(),
      pause: vi.fn(),
      end: vi.fn(),
      dismissOffer: vi.fn(),
      startPoint: null,
      trackLine: [],
    },
    view: state.view,
  }),
  useNow: () => Date.now(),
}));
vi.mock('./useWakeLock', () => ({ useWakeLock: () => state.wakeLock }));
vi.mock('./useFollowCamera', () => ({
  useFollowCamera: () => ({ following: true, recentre: vi.fn() }),
}));
vi.mock('../loops/useMapSignals', () => ({
  useMapSignals: () => ({ moves: 0, moving: false, idle: true }),
}));
vi.mock('./useWayHome', () => ({
  useWayHome: () => ({ wayHome: state.wayHome, find: state.find, reset: state.reset }),
}));
vi.mock('./PowerNotice', () => ({ PowerNotice: () => null }));
vi.mock('../../lib/platform/geo', () => ({
  geo: { updateNotification: vi.fn(() => Promise.resolve()) },
}));
vi.mock('../../lib/settings', () => ({ useSettings: () => ({ settings: { units: 'km' } }) }));
vi.mock('../../lib/dogData/config', () => ({ configuredDogData: () => null }));
vi.mock('../../lib/map', () => ({
  WalkMap: ({ description }: { description?: string }) => (
    <div data-testid="walk-map" data-description={description ?? ''}>
      <button type="button">map credits</button>
    </div>
  ),
}));
vi.mock('../loops/MapCredits', () => ({ MapCredits: () => null }));

import { ActiveWalk } from './ActiveWalk';
import { fixtureDraft } from '../summary/fixtures';
import { offRouteStrings } from './offRouteStrings';

const [loop] = makeLoops({
  goal: { kind: 'time', minutes: 20 },
  start: { lat: 51.4618, lng: -0.1384 },
  startSource: 'gps',
});
const plan = { kind: 'start', loop, start: loop!.start } as RecordingPlan;

function recording(patch: Partial<RecorderView> = {}): RecorderView {
  return {
    status: 'recording',
    failure: null,
    walkId: 'w1',
    startedAt: Date.now(),
    pauses: [],
    distanceM: 120,
    fixCount: 3,
    position: null,
    lastFix: null,
    lastFixAt: Date.now(),
    clockOffsetMs: 0,
    weakGps: false,
    progress: { share: 0.1, phase: 'on', reversed: false } as unknown as RecorderView['progress'],
    routeLine: null,
    walkedLine: null,
    wayHomeLine: null,
    offRoute: null,
    offerWayHome: false,
    autoEnd: false,
    locationLost: false,
    savedCount: 0,
    savedAt: 0,
    ...patch,
  } as RecorderView;
}

function show(patch: Partial<RecorderView> = {}, recordingPlan: RecordingPlan = plan) {
  state.view = recording(patch);
  const ui = () => (
    <MemoryRouter>
      <ActiveWalk plan={recordingPlan} onFinished={vi.fn()} onBack={vi.fn()} />
    </MemoryRouter>
  );
  const r = render(ui());
  return {
    again(next: Partial<RecorderView>) {
      state.view = recording(next);
      r.rerender(ui());
    },
  };
}

beforeEach(() => {
  state.wakeLock = 'held';
  state.wayHome = { status: 'idle' };
  state.find = vi.fn();
  state.reset = vi.fn();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
      unobserve() {}
    },
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the walking screen (T26)', () => {
  it('M5: the h1 is the first thing in the page, comes before every other heading, and wraps', () => {
    show({
      offRoute: {
        status: 'off',
        event: 'nudge',
        distanceM: 80,
        offForSec: 12,
        bearingDeg: 90,
      } as never,
    });
    const headings = screen.getAllByRole('heading');
    expect(headings[0]?.tagName).toBe('H1');
    expect(headings[0]?.textContent).toBe(loop!.autoName);
    expect(headings.filter((h) => h.tagName === 'H1')).toHaveLength(1);
    expect(headings[0]?.className).not.toContain('truncate');
    expect(headings[0]?.className).toContain('break-words');
  });

  it('M6: Pause and End walk come before the map in the page; the map is still on top on screen', () => {
    show();
    const pause = screen.getByRole('button', { name: t.pause });
    const end = screen.getByRole('button', { name: t.end });
    const map = screen.getByTestId('walk-map');
    for (const control of [pause, end]) {
      expect(control.compareDocumentPosition(map) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    expect(map.parentElement?.className).toContain('order-1');
  });

  it('B2: the notices live in the map’s box and scroll there; the panel has its own cap and pinned buttons', () => {
    show();
    const notices = screen.getByTestId('walk-notices');
    expect(notices.className).toContain('max-h-full');
    expect(notices.className).toContain('overflow-y-auto');
    expect(notices.parentElement).toBe(screen.getByTestId('walk-map').parentElement);
    const panel = screen.getByTestId('walk-panel');
    expect(panel.className).toContain('max-h-[55dvh]');
    expect(panel.contains(notices)).toBe(false);
    // The buttons are outside the part that scrolls.
    const scroller = panel.querySelector('.overflow-y-auto');
    expect(scroller).not.toBeNull();
    expect(scroller?.contains(screen.getByRole('button', { name: t.pause }))).toBe(false);
  });

  it('S6: the weak-GPS and screen-on text is said by live regions that were already there', () => {
    const view = show();
    const gps = screen.getByTestId('walk-live-gps');
    const notice = screen.getByTestId('walk-live-notice');
    expect(notice.textContent).toContain(t.screenOn.title);
    expect(gps.textContent).toBe('');
    view.again({ weakGps: true });
    expect(screen.getByTestId('walk-live-gps')).toBe(gps);
    expect(gps.textContent).toBe(t.gpsWeak);
    // The banners are plain boxes: no second, inserted live region.
    expect(screen.getByTestId('gps-weak').getAttribute('role')).toBeNull();
    expect(screen.getByTestId('screen-on-notice').getAttribute('role')).toBeNull();
  });

  it('S6: an urgent banner is still an alert', () => {
    show({ locationLost: true });
    expect(screen.getByTestId('location-lost').getAttribute('role')).toBe('alert');
  });

  it('M10: the map is described by the loop and how much is walked', () => {
    show();
    expect(screen.getByTestId('walk-map').getAttribute('data-description')).toMatch(
      /^The loop is .+\. You have walked 10% of it\.$/,
    );
  });
});

describe('decision 67: a loop that starts away, and a free walk', () => {
  const off = {
    status: 'off',
    event: 'nudge',
    distanceM: 80,
    offForSec: 12,
    bearingDeg: 90,
  } as never;

  it('says nothing about the loop on the walk back from it', () => {
    const done = {
      phase: 'tracking',
      share: 0.98,
      reversed: false,
      remainingM: 40,
      loopLengthM: 3000,
    } as unknown as RecorderView['progress'];
    const view = show({ offRoute: off, offerWayHome: true, progress: done });
    expect(screen.queryByTestId('off-route-nudge')).toBeNull();
    expect(screen.getByTestId('walking-screen').dataset.homeward).toBe('true');
    // Still round the loop: the nudge shows as before.
    view.again({ offRoute: off, progress: { ...done!, remainingM: 900, share: 0.7 } });
    expect(screen.getByTestId('off-route-nudge')).toBeTruthy();
  });

  // A free walk is a resumed draft with no loop; it began at the draft's first fix.
  const draft = fixtureDraft('free', { loopId: null });
  const freePlan: RecordingPlan = { kind: 'resume', draft, loop: null };
  const first = draft.track[0]!;
  /** `metres` north of where the free walk began. */
  const north = (metres: number): [number, number] => [first.lng, first.lat + metres / 111_320];

  it('offers "Way home" on a free walk once 100 m from the start, after Pause and End walk', () => {
    const view = show({ progress: null, position: north(50) }, freePlan);
    expect(screen.queryByTestId('free-way-home')).toBeNull();
    view.again({ progress: null, position: north(120) });
    const button = screen.getByRole('button', { name: offRouteStrings.freeAction });
    const end = screen.getByRole('button', { name: t.end });
    expect(end.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // A hysteresis: it stays at 80 m, and goes within 60 m.
    view.again({ progress: null, position: north(80) });
    expect(screen.getByTestId('free-way-home')).toBeTruthy();
    view.again({ progress: null, position: north(40) });
    expect(screen.queryByTestId('free-way-home')).toBeNull();
  });

  it('works the way out on the phone from the draft start, and the same button hides it', () => {
    const view = show({ progress: null, position: north(300) }, freePlan);
    screen.getByRole('button', { name: offRouteStrings.freeAction }).click();
    expect(state.find).toHaveBeenCalledTimes(1);
    const [input] = state.find.mock.calls[0]! as [{ start: [number, number]; loop: unknown }];
    expect(input.start).toEqual([first.lng, first.lat]);
    expect(input.loop).toBeNull();

    state.wayHome = {
      status: 'active',
      coordinates: [north(300), north(0)],
      distanceMeters: 300,
      durationSeconds: 250,
      straightMeters: 0,
    };
    view.again({ progress: null, position: north(300) });
    const card = screen.getByTestId('way-home-card');
    expect(card.textContent).toContain(offRouteStrings.activeTrack);
    // No "Back to the loop" on a free walk: the panel's button hides the way.
    expect(card.querySelector('button')).toBeNull();
    screen.getByRole('button', { name: offRouteStrings.freeHide }).click();
    expect(state.reset).toHaveBeenCalledTimes(1);
  });

  it('has no "Way home" button on a loop walk', () => {
    show({ position: north(500) });
    expect(screen.queryByTestId('free-way-home')).toBeNull();
  });
});
