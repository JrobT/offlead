import type { OffRouteUpdate } from '@offlead/core';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/platform/haptics', () => ({ haptic: vi.fn(() => Promise.resolve()) }));
import { haptic } from '../../lib/platform/haptics';
import { OffRouteNudge, type OffRouteNudgeProps, type WayHomeState } from './OffRouteNudge';
import {
  compassWord,
  formatDistance,
  formatMinutes,
  offRouteStrings as s,
} from './offRouteStrings';

const upd = (patch: Partial<OffRouteUpdate> = {}): OffRouteUpdate => ({
  status: 'off',
  event: null,
  distanceM: 87,
  offForSec: 20,
  nearest: [-0.1475, 51.4588],
  bearingDeg: 90,
  used: true,
  ...patch,
});

const idle: WayHomeState = { status: 'idle' };
const active = (
  patch: Partial<Extract<WayHomeState, { status: 'active' }>> = {},
): WayHomeState => ({
  status: 'active',
  coordinates: [
    [0, 0],
    [1, 1],
  ],
  distanceMeters: 1240,
  durationSeconds: 1030,
  straightMeters: 0,
  ...patch,
});
let props: OffRouteNudgeProps;
const setup = (patch: Partial<OffRouteNudgeProps> = {}) => {
  props = {
    update: upd(),
    offerWayHome: false,
    wayHome: idle,
    onFindWayHome: vi.fn(),
    onDismiss: vi.fn(),
    ...patch,
  };
  return render(<OffRouteNudge {...props} />);
};
const again = (r: ReturnType<typeof render>, patch: Partial<OffRouteNudgeProps>) => {
  props = { ...props, ...patch };
  r.rerender(<OffRouteNudge {...props} />);
};

beforeEach(() => vi.mocked(haptic).mockClear());
afterEach(cleanup);

describe('OffRouteNudge', () => {
  it('shows nothing before a fix and when on route', () => {
    setup({ update: null });
    expect(screen.queryByTestId('off-route-nudge')).toBeNull();
    cleanup();
    setup({ update: upd({ status: 'on', distanceM: 3 }) });
    expect(screen.queryByTestId('off-route-nudge')).toBeNull();
    cleanup();
    setup({ update: upd({ status: 'drifting' }) });
    expect(screen.queryByTestId('off-route-nudge')).toBeNull();
  });

  it('on the nudge: "Back this way", an arrow at the bearing, the distance, no offer', () => {
    setup({ update: upd({ event: 'nudge', bearingDeg: 90 }) });
    expect(screen.getByRole('heading', { name: 'Back this way' })).toBeTruthy();
    const arrow = screen.getByRole('img', { name: 'Back this way: east' });
    expect(arrow.getAttribute('data-bearing')).toBe('90');
    expect(screen.getByText('The route is about 90 m away.')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
    expect(haptic).toHaveBeenCalledExactlyOnceWith('nudge');
  });

  it('turns the arrow the short way round the compass', async () => {
    const r = setup({ update: upd({ bearingDeg: 350 }) });
    const rotation = () =>
      (screen.getByTestId('off-route-arrow').firstElementChild as HTMLElement).style.transform;
    expect(rotation()).toBe('rotate(-10deg)');
    again(r, { update: upd({ bearingDeg: 10 }) });
    // 350 -> 10 is 20 degrees clockwise (-10 -> 10), not a 340 degree swing back.
    expect(screen.getByTestId('off-route-arrow').getAttribute('data-bearing')).toBe('10');
    await waitFor(() => expect(rotation()).toBe('rotate(10deg)'), { timeout: 3000 });
  });

  it('falls back to a plain compass when there is no bearing', () => {
    setup({ update: upd({ bearingDeg: undefined }) });
    expect(screen.queryByTestId('off-route-arrow')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Back this way' })).toBeTruthy();
  });

  it('buzzes once per episode, and again in the next one', () => {
    const r = setup({ update: upd({ event: 'nudge' }) });
    again(r, { update: upd({ event: null }) });
    again(r, { update: upd({ status: 'farOff', event: 'offerWayHome' }) });
    expect(haptic).toHaveBeenCalledTimes(1);
    again(r, { update: upd({ status: 'on', event: 'backOnRoute', distanceM: 2 }) });
    again(r, { update: upd({ event: 'nudge' }) });
    expect(haptic).toHaveBeenCalledTimes(2);
  });

  it('buzzes for the offer when the nudge was skipped', () => {
    setup({ update: upd({ status: 'farOff', event: 'offerWayHome' }), offerWayHome: true });
    expect(haptic).toHaveBeenCalledExactlyOnceWith('offer');
  });

  it('does not buzz on stale updates (no event)', () => {
    setup({ update: upd({ event: null }) });
    expect(haptic).not.toHaveBeenCalled();
  });

  it('announces politely, once per episode, from a region that was already there', () => {
    const r = setup({ update: null });
    const live = screen.getByRole('status');
    expect(live.textContent).toBe('');
    again(r, { update: upd({ event: 'nudge' }) });
    expect(live.textContent).toBe(s.announce);
    // Still off route and nothing new to say: the same words are not spoken again.
    again(r, { update: upd({ event: null, distanceM: 120 }) });
    expect(live.textContent).toBe(s.announce);
    again(r, { update: upd({ status: 'on', distanceM: 1 }), offerWayHome: false });
    expect(screen.getByTestId('off-route-live')).toBe(live);
    expect(live.textContent).toBe('');
  });

  it('announces the way-home offer when it appears, once (S6: it was silent)', () => {
    const r = setup({ update: upd({ event: 'nudge' }) });
    const live = screen.getByTestId('off-route-live');
    expect(live.textContent).toBe(s.announce);
    again(r, { update: upd({ status: 'farOff', event: 'offerWayHome' }), offerWayHome: true });
    // The nudge was spoken already: only what is new is said now.
    expect(live.textContent).toBe(s.announceOffer);
    again(r, {
      update: upd({ status: 'farOff', event: null, distanceM: 400 }),
      offerWayHome: true,
    });
    expect(live.textContent).toBe(s.announceOffer);
    expect(screen.getByTestId('off-route-live')).toBe(live);
  });

  it('says both, once, when the nudge was skipped and the offer comes first', () => {
    setup({ update: upd({ status: 'farOff', event: 'offerWayHome' }), offerWayHome: true });
    expect(screen.getByTestId('off-route-live').textContent).toBe(
      `${s.announce} ${s.announceOffer}`,
    );
  });

  it('speaks the way home from the same region, and keeps the cards quiet', () => {
    const r = setup({ update: upd({ status: 'farOff' }), offerWayHome: true });
    const live = screen.getByTestId('off-route-live');
    again(r, { update: upd({ status: 'on', distanceM: 0 }), wayHome: active() });
    expect(live.textContent).toBe(`${s.activeTitle}. ${s.activeBody('1.2 km', '17 min')}`);
    // Only the one live region: the cards no longer insert their own `role="status"`.
    expect(screen.getAllByRole('status')).toHaveLength(1);
    // Nothing can fail any more: no alert, no "Try again".
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('offers a way home, and "Not now" dismisses', () => {
    setup({ update: upd({ status: 'farOff' }), offerWayHome: true });
    fireEvent.click(screen.getByRole('button', { name: 'Find a way home from here' }));
    expect(props.onFindWayHome).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(props.onDismiss).toHaveBeenCalledTimes(1);
    // The arrow stays while they are still off the route.
    expect(screen.getByRole('img', { name: /Back this way/ })).toBeTruthy();
  });

  it('active: says how far, keeps recording, and can be dismissed', () => {
    setup({
      update: upd({ status: 'on', distanceM: 0 }),
      offerWayHome: false,
      wayHome: active(),
    });
    expect(screen.getByRole('heading', { name: s.activeTitle })).toBeTruthy();
    // The card shows it, and the live region says it (one `role=status` for the card).
    expect(
      screen.getAllByText(/1\.2 km to the start, about 17 min\. We’re still recording\./),
    ).toHaveLength(2);
    expect(screen.queryByText(/straight line/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: s.activeAction }));
    expect(props.onDismiss).toHaveBeenCalledTimes(1);
  });

  it('active with a long straight leg: says so, on the card and aloud', () => {
    setup({
      update: upd({ status: 'on', distanceM: 0 }),
      wayHome: active({ straightMeters: 320 }),
    });
    const warning = 'About 320 m of it is a straight line, so pick a safe way across.';
    expect(screen.getByTestId('way-home-card').textContent).toContain(warning);
    expect(screen.getByTestId('off-route-live').textContent).toContain(warning);
    expect(warning).not.toMatch(/!|oops|sorry|api/i);
  });

  it('shows the way home and the straight leg in miles when the walker uses miles', () => {
    setup({
      units: 'mi',
      update: upd({ status: 'on', distanceM: 0 }),
      wayHome: active({ straightMeters: 320 }),
    });
    const card = screen.getByTestId('way-home-card').textContent ?? '';
    expect(card).toContain('0.8 mi to the start, about 17 min.');
    expect(card).toContain('About 0.2 mi of it is a straight line');
    expect(card).not.toMatch(/\bkm\b|\d m\b/);
    expect(screen.getByTestId('off-route-live').textContent).toContain('0.8 mi to the start');
  });

  it('says how far the route is in miles', () => {
    setup({ units: 'mi', update: upd({ distanceM: 480 }) });
    expect(screen.getByText('The route is about 0.3 mi away.')).toBeTruthy();
  });

  it('keeps metres and kilometres by default', () => {
    setup({ update: upd({ distanceM: 87 }) });
    expect(screen.getByText('The route is about 90 m away.')).toBeTruthy();
  });
});

describe('copy helpers', () => {
  it('names compass points', () => {
    expect([0, 44, 90, 180, 270, 315, 359, -90].map(compassWord)).toEqual([
      'north',
      'north-east',
      'east',
      'south',
      'west',
      'north-west',
      'north',
      'west',
    ]);
  });
  it('rounds distances', () => {
    expect(formatDistance(4)).toBe('10 m');
    expect(formatDistance(87)).toBe('90 m');
    expect(formatDistance(999)).toBe('1000 m');
    expect(formatDistance(1240)).toBe('1.2 km');
  });
  it('rounds distances in miles', () => {
    expect(formatDistance(4, 'mi')).toBe('0.01 mi');
    expect(formatDistance(87, 'mi')).toBe('0.05 mi');
    expect(formatDistance(160, 'mi')).toBe('0.10 mi');
    expect(formatDistance(220, 'mi')).toBe('0.1 mi');
    expect(formatDistance(1240, 'mi')).toBe('0.8 mi');
    expect(formatDistance(1240, 'km')).toBe('1.2 km');
  });
  it('rounds minutes, never below one', () => {
    expect(formatMinutes(10)).toBe('1 min');
    expect(formatMinutes(1030)).toBe('17 min');
  });
});
