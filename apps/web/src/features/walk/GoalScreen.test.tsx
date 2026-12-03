import { encodePostcodeShard } from '@offlead/core';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GeoError } from '../../lib/platform/geoError';
import type { GeoPermission } from '../../lib/platform/types';
import { strings } from '../../strings';
import { LOOPS_PATH } from '../loops/contract';
import { currentSettings, resetSettingsStoreForTests } from '../../lib/settings';
import { GoalScreen } from './GoalScreen';
import { choosePostcodeStart, resetIntroChoiceForTests } from './intro';

const geoMock = vi.hoisted(() => ({
  permission: vi.fn<() => Promise<GeoPermission>>(),
  currentPosition: vi.fn(),
}));
vi.mock('../../lib/platform/geo', () => ({ geo: geoMock }));
const nativeMock = vi.hoisted(() => ({ openLocationSettings: vi.fn(async () => {}) }));
vi.mock('../../lib/platform/offleadNative', () => ({ OffleadNative: nativeMock }));
const platform = vi.hoisted(() => ({ native: false }));
vi.mock('@capacitor/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@capacitor/core')>()),
  Capacitor: { isNativePlatform: () => platform.native },
}));

const t = strings.goal;
const FIX = { lat: 51.5, lng: -0.12, t: 1, accuracy: 5 };

/** Stands in for the loops screen: shows the query the goal screen sent. */
function SentQuery() {
  return <pre data-testid="loop-query">{JSON.stringify(useLocation().state)}</pre>;
}

function mount() {
  return render(
    <MemoryRouter initialEntries={['/']}>
      <Routes>
        <Route index element={<GoalScreen />} />
        <Route path={LOOPS_PATH} element={<SentQuery />} />
      </Routes>
    </MemoryRouter>,
  );
}

const sentQuery = async () =>
  JSON.parse((await screen.findByTestId('loop-query')).textContent ?? '{}') as unknown;

beforeEach(() => {
  resetSettingsStoreForTests();
  geoMock.permission.mockReset();
  geoMock.currentPosition.mockReset();
  nativeMock.openLocationSettings.mockClear();
  platform.native = false;
  resetIntroChoiceForTests();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('GoalScreen', () => {
  it('shows Teemo on the illustrated map and the privacy line until a goal is chosen (T34)', async () => {
    geoMock.permission.mockResolvedValue('prompt');
    mount();
    const map = screen.getByTestId('home-map');
    expect(map.contains(screen.getByTestId('teemo'))).toBe(true);
    expect(map.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    expect(screen.getByText(strings.home.privacy)).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: t.minutes(20) }));
    await screen.findByText(t.explainerBody);
    expect(screen.queryByText(strings.home.privacy)).toBeNull();
  });

  it('after "Type a postcode instead" in the intro, a chip opens the postcode field at once', async () => {
    geoMock.permission.mockResolvedValue('prompt');
    choosePostcodeStart();
    mount();
    fireEvent.click(screen.getByRole('radio', { name: t.minutes(40) }));
    await screen.findByText(strings.location.refused);
    expect(screen.getByRole('textbox', { name: t.postcodeLabel })).toBeTruthy();
    expect(screen.queryByText(t.explainerTitle)).toBeNull();
  });

  it('shows no form before a goal is chosen', () => {
    mount();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByText(t.explainerTitle)).toBeNull();
    expect(
      screen.getByRole('heading', {
        level: 1,
        name: strings.home.greeting(new Date().getHours()),
      }),
    ).toBeTruthy();
    expect(screen.getByTestId('teemo').getAttribute('data-pose')).toBe('idle');
  });

  it('with location granted, one fix goes straight to the loops screen', async () => {
    geoMock.permission.mockResolvedValue('granted');
    geoMock.currentPosition.mockResolvedValue(FIX);
    mount();
    fireEvent.click(screen.getByRole('radio', { name: t.stepsLabel }));
    fireEvent.click(screen.getByRole('radio', { name: t.stepsAria(5000) }));
    expect(await sentQuery()).toEqual({
      goal: { kind: 'steps', steps: 5000 },
      start: { lat: 51.5, lng: -0.12 },
      startSource: 'gps',
    });
    expect(geoMock.currentPosition).toHaveBeenCalledTimes(1);
  });

  it('first time: explains, then asks', async () => {
    geoMock.permission.mockResolvedValue('prompt');
    geoMock.currentPosition.mockResolvedValue(FIX);
    mount();
    fireEvent.click(screen.getByRole('radio', { name: t.minutes(40) }));
    await screen.findByText(t.explainerBody);
    expect(geoMock.currentPosition).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: t.explainerAllow }));
    expect(await sentQuery()).toMatchObject({
      goal: { kind: 'time', minutes: 40 },
      startSource: 'gps',
    });
  });

  it('refused location shows the postcode field with the refused copy', async () => {
    geoMock.permission.mockResolvedValue('prompt');
    geoMock.currentPosition.mockRejectedValue(new GeoError('denied', 'no'));
    mount();
    fireEvent.click(screen.getByRole('radio', { name: t.minutes(20) }));
    fireEvent.click(await screen.findByRole('button', { name: t.explainerAllow }));
    await screen.findByText(strings.location.refused);
    expect(screen.getByRole('textbox', { name: t.postcodeLabel })).toBeTruthy();
  });

  it('Location off says so (not "no problem"), keeps the postcode field, and offers settings on the phone', async () => {
    platform.native = true;
    geoMock.permission.mockResolvedValue('granted');
    geoMock.currentPosition.mockRejectedValueOnce(new GeoError('off', 'off'));
    mount();
    fireEvent.click(screen.getByRole('radio', { name: t.minutes(20) }));
    await screen.findByText(t.locationOff);
    expect(screen.queryByText(strings.location.refused)).toBeNull();
    expect(screen.getByRole('textbox', { name: t.postcodeLabel })).toBeTruthy();

    // Opening settings, then coming back, tries again and goes on if Location is now on.
    geoMock.currentPosition.mockResolvedValueOnce(FIX);
    fireEvent.click(screen.getByRole('button', { name: t.openLocationSettings }));
    await waitFor(() => expect(nativeMock.openLocationSettings).toHaveBeenCalledTimes(1));
    await Promise.resolve();
    document.dispatchEvent(new Event('visibilitychange'));
    expect(await sentQuery()).toMatchObject({ startSource: 'gps' });
  });

  it('on the web, Location off offers no settings button, only the postcode field', async () => {
    geoMock.permission.mockResolvedValue('granted');
    geoMock.currentPosition.mockRejectedValue(new GeoError('off', 'off'));
    mount();
    fireEvent.click(screen.getByRole('radio', { name: t.minutes(20) }));
    await screen.findByText(t.locationOff);
    expect(screen.queryByRole('button', { name: t.openLocationSettings })).toBeNull();
    expect(screen.getByRole('textbox', { name: t.postcodeLabel })).toBeTruthy();
  });

  it('a refusal still gets the refused copy and no settings button', async () => {
    platform.native = true;
    geoMock.permission.mockResolvedValue('granted');
    geoMock.currentPosition.mockRejectedValue(new GeoError('denied', 'no'));
    mount();
    fireEvent.click(screen.getByRole('radio', { name: t.minutes(20) }));
    await screen.findByText(strings.location.refused);
    expect(screen.queryByRole('button', { name: t.openLocationSettings })).toBeNull();
  });

  it('a postcode that fails shows an inline error; a good one navigates', async () => {
    geoMock.permission.mockResolvedValue('denied');
    // Our own area files (startPointApi.ts): ZZ has none, SW has the landmark.
    const sw = encodePostcodeShard('SW', [{ postcode: 'SW1A 1AA', lat: 51.4, lng: -0.14 }]);
    const fetchMock = vi.fn(async (url: string) =>
      url.endsWith('/SW.json')
        ? new Response(JSON.stringify(sw))
        : new Response('Not found', { status: 404 }),
    );
    vi.stubGlobal('fetch', fetchMock);
    mount();
    fireEvent.click(screen.getByRole('radio', { name: t.minutes(60) }));
    const box = await screen.findByRole('textbox', { name: t.postcodeLabel });
    fireEvent.change(box, { target: { value: 'ZZ9 9ZZ' } });
    fireEvent.click(screen.getByRole('button', { name: t.postcodeGo }));
    expect(await screen.findByText(t.postcodeInvalid)).toBeTruthy();
    expect(box.getAttribute('aria-invalid')).toBe('true');

    fireEvent.change(box, { target: { value: 'SW1A 1AA' } });
    fireEvent.click(screen.getByRole('button', { name: t.postcodeGo }));
    expect(await sentQuery()).toEqual({
      goal: { kind: 'time', minutes: 60 },
      start: { lat: 51.4, lng: -0.14 },
      startSource: 'postcode',
    });
  });

  it('remembers the chosen goal when the screen is opened again', async () => {
    geoMock.permission.mockResolvedValue('denied');
    const first = mount();
    fireEvent.click(screen.getByRole('radio', { name: t.minutes(40) }));
    await screen.findByRole('textbox', { name: t.postcodeLabel });
    // The save is async; on a loaded machine it can land after the remount.
    await waitFor(() => expect(currentSettings()?.lastGoal).toEqual({ kind: 'time', minutes: 40 }));
    first.unmount();
    mount();
    // The remount reads the settings back from IndexedDB: over a second on CI, over 3 s in a loaded run.
    await waitFor(
      () =>
        expect(
          screen.getByRole('radio', { name: t.minutes(40) }).getAttribute('aria-checked'),
        ).toBe('true'),
      { timeout: 15_000 },
    );
    // The test's own limit must exceed the waitFor above (both were 5 s: timed out on CI, 2026-11-01).
  }, 20_000);

  it('custom: checks the range, then asks for a start point', async () => {
    geoMock.permission.mockResolvedValue('granted');
    geoMock.currentPosition.mockResolvedValue(FIX);
    mount();
    fireEvent.click(screen.getByRole('radio', { name: t.custom }));
    const box = screen.getByRole('textbox', { name: t.customMinutesLabel });
    fireEvent.change(box, { target: { value: '500' } });
    fireEvent.click(screen.getByRole('button', { name: t.customGo }));
    expect(await screen.findByText(t.customMinutesError)).toBeTruthy();
    expect(geoMock.permission).not.toHaveBeenCalled();
    fireEvent.change(box, { target: { value: '25' } });
    fireEvent.click(screen.getByRole('button', { name: t.customGo }));
    expect(await sentQuery()).toMatchObject({ goal: { kind: 'time', minutes: 25 } });
  });
});

describe('greeting', () => {
  it('follows the time of day', () => {
    const at = (hour: number) => strings.home.greeting(hour).split('!')[0];
    expect([3, 4, 11, 12, 16, 17, 23, 0].map(at)).toEqual([
      'Evening',
      'Morning',
      'Morning',
      'Afternoon',
      'Afternoon',
      'Evening',
      'Evening',
      'Evening',
    ]);
    expect(strings.home.greeting(9)).toBe(`Morning! ${strings.home.question}`);
  });
});
