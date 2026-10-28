import { afterEach, describe, expect, it, vi } from 'vitest';

const { impact, native } = vi.hoisted(() => ({
  impact: vi.fn(() => Promise.resolve()),
  native: vi.fn(() => false),
}));
vi.mock('@capacitor/haptics', () => ({
  Haptics: { impact },
  ImpactStyle: { Light: 'LIGHT', Medium: 'MEDIUM' },
}));
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: native } }));

import { haptic } from './haptics';

afterEach(() => {
  vi.restoreAllMocks();
  impact.mockClear();
  native.mockReturnValue(false);
  Reflect.deleteProperty(navigator, 'vibrate');
});

describe('haptic', () => {
  it('vibrates through the browser API on the web', async () => {
    const vibrate = vi.fn(() => true);
    Object.defineProperty(navigator, 'vibrate', { value: vibrate, configurable: true });
    await haptic('nudge');
    expect(vibrate).toHaveBeenCalledWith([60]);
    expect(impact).not.toHaveBeenCalled();
  });

  it('does nothing, quietly, where vibrate is missing', async () => {
    await expect(haptic('nudge')).resolves.toBeUndefined();
  });

  it('uses the Capacitor plugin in the app', async () => {
    native.mockReturnValue(true);
    await haptic('nudge');
    expect(impact).toHaveBeenCalledWith({ style: 'MEDIUM' });
  });

  it('pulses twice for the offer in the app', async () => {
    native.mockReturnValue(true);
    await haptic('offer');
    expect(impact).toHaveBeenCalledTimes(2);
  });

  it('never throws when the plugin fails', async () => {
    native.mockReturnValue(true);
    impact.mockRejectedValueOnce(new Error('no motor'));
    await expect(haptic('nudge')).resolves.toBeUndefined();
  });
});
