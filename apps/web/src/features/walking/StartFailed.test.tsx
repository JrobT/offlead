// A walk that couldn't start says why (release test, 29 Oct: Location switched off showed
// "We couldn't start recording"). Android offers the Location settings; the web says where.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const platform = vi.hoisted(() => ({ native: false }));
vi.mock('@capacitor/core', async (importOriginal) => {
  const real = await importOriginal<typeof import('@capacitor/core')>();
  return {
    ...real,
    Capacitor: { ...real.Capacitor, isNativePlatform: () => platform.native },
  };
});
const openLocationSettings = vi.hoisted(() => vi.fn(() => Promise.resolve()));
vi.mock('../../lib/platform/offleadNative', () => ({
  OffleadNative: { openLocationSettings },
}));

import { StartFailed } from './StartFailed';
import { walkingStrings as t } from './walkingStrings';

function visibility(state: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
}

afterEach(() => {
  cleanup();
  platform.native = false;
  openLocationSettings.mockClear();
  visibility('visible');
});

describe('StartFailed', () => {
  it('Location off on Android: says so, opens the settings, and tries again on the way back', async () => {
    platform.native = true;
    const onRetry = vi.fn();
    const onBack = vi.fn();
    render(<StartFailed failure="off" onRetry={onRetry} onBack={onBack} />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(t.locationOff.title);
    expect(screen.getByText(t.locationOff.body)).toBeTruthy();
    expect(screen.queryByText(t.unavailable.body)).toBeNull();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: t.locationOff.openSettings }));
    });
    expect(openLocationSettings).toHaveBeenCalledOnce();
    visibility('hidden'); // in the phone's settings
    expect(onRetry).not.toHaveBeenCalled();
    visibility('visible'); // back in Offlead
    expect(onRetry).toHaveBeenCalledOnce();
    visibility('hidden');
    visibility('visible');
    expect(onRetry).toHaveBeenCalledOnce(); // only the first return

    fireEvent.click(screen.getByRole('button', { name: t.denied.retry }));
    expect(onRetry).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole('button', { name: t.denied.back }));
    expect(onBack).toHaveBeenCalledOnce();
  });

  it('Location off on the web: says where the switch is, with no settings button', () => {
    render(<StartFailed failure="off" onRetry={() => {}} onBack={() => {}} />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(t.locationOff.title);
    expect(screen.getByText(t.locationOff.bodyWeb)).toBeTruthy();
    expect(screen.queryByRole('button', { name: t.locationOff.openSettings })).toBeNull();
    expect(screen.getByRole('button', { name: t.denied.retry })).toBeTruthy();
    expect(screen.getByRole('button', { name: t.denied.back })).toBeTruthy();
  });

  it('keeps the other reasons as they were, with no settings button', () => {
    platform.native = true;
    render(<StartFailed failure="unavailable" onRetry={() => {}} onBack={() => {}} />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(t.unavailable.title);
    expect(screen.queryByRole('button', { name: t.locationOff.openSettings })).toBeNull();
    cleanup();
    render(<StartFailed failure="denied" onRetry={() => {}} onBack={() => {}} />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(t.denied.title);
  });
});
