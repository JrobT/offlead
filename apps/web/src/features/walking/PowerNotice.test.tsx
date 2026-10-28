import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const platform = { native: true };
const native = {
  powerStatus: vi.fn(async () => ({
    ignoringBatteryOptimizations: false,
    powerSaveMode: false,
    deviceIdleMode: false,
  })),
  deviceInfo: vi.fn(async () => ({ manufacturer: 'samsung', sdkInt: 36 })),
  openPowerSettings: vi.fn<(options: { target: string }) => Promise<void>>(async () => {}),
};

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => platform.native },
  registerPlugin: () => native,
}));

const { PowerNotice, powerStrings, SLEEP_TIP_KEY } = await import('./PowerNotice');

async function renderNotice() {
  render(<PowerNotice />);
  await act(async () => {});
}

beforeEach(() => {
  platform.native = true;
  localStorage.clear();
  vi.clearAllMocks();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('PowerNotice', () => {
  it('renders nothing on the web', async () => {
    platform.native = false;
    await renderNotice();
    expect(screen.queryByTestId('power-notice')).toBeNull();
    expect(native.powerStatus).not.toHaveBeenCalled();
  });

  it('warns while Battery saver is on, and opens its settings', async () => {
    native.powerStatus.mockResolvedValue({
      ignoringBatteryOptimizations: true,
      powerSaveMode: true,
      deviceIdleMode: false,
    });
    await renderNotice();
    expect(screen.getByRole('status').textContent).toContain(powerStrings.saverTitle);
    expect(screen.getByTestId('power-notice').textContent).toContain(powerStrings.saverTitle);
    fireEvent.click(screen.getByRole('button', { name: powerStrings.saverAction }));
    expect(native.openPowerSettings).toHaveBeenCalledWith({ target: 'batterySaver' });
  });

  it('shows one card at a time: Battery saver before the Samsung tip', async () => {
    native.powerStatus.mockResolvedValue({
      ignoringBatteryOptimizations: false,
      powerSaveMode: true,
      deviceIdleMode: false,
    });
    await renderNotice();
    const text = screen.getByTestId('power-notice').textContent ?? '';
    expect(text).toContain(powerStrings.saverTitle);
    expect(screen.queryByRole('button', { name: powerStrings.sleepDismiss })).toBeNull();
  });

  it('shows the Samsung sleeping-apps tip until dismissed, for good', async () => {
    native.powerStatus.mockResolvedValue({
      ignoringBatteryOptimizations: false,
      powerSaveMode: false,
      deviceIdleMode: false,
    });
    await renderNotice();
    expect(screen.getByText(powerStrings.sleepTitle)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: powerStrings.sleepAction }));
    expect(native.openPowerSettings).toHaveBeenCalledWith({ target: 'app' });

    fireEvent.click(screen.getByRole('button', { name: powerStrings.sleepDismiss }));
    expect(screen.queryByText(powerStrings.sleepTitle)).toBeNull();
    expect(localStorage.getItem(SLEEP_TIP_KEY)).toBe('dismissed');

    cleanup();
    await renderNotice();
    expect(screen.queryByTestId('power-notice')).toBeNull();
  });

  it('skips the tip once the app is Unrestricted, and on other makers', async () => {
    native.powerStatus.mockResolvedValue({
      ignoringBatteryOptimizations: true,
      powerSaveMode: false,
      deviceIdleMode: false,
    });
    await renderNotice();
    expect(screen.queryByTestId('power-notice')).toBeNull();

    cleanup();
    native.powerStatus.mockResolvedValue({
      ignoringBatteryOptimizations: false,
      powerSaveMode: false,
      deviceIdleMode: false,
    });
    native.deviceInfo.mockResolvedValueOnce({ manufacturer: 'google', sdkInt: 36 });
    await renderNotice();
    expect(screen.queryByTestId('power-notice')).toBeNull();
  });

  it('picks up Battery saver switched on mid-walk', async () => {
    vi.useFakeTimers();
    native.powerStatus.mockResolvedValue({
      ignoringBatteryOptimizations: true,
      powerSaveMode: false,
      deviceIdleMode: false,
    });
    await renderNotice();
    // The live region is always mounted, and empty until there is something to say.
    expect(screen.getByRole('status').textContent).toBe('');

    native.powerStatus.mockResolvedValue({
      ignoringBatteryOptimizations: true,
      powerSaveMode: true,
      deviceIdleMode: false,
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(screen.getByRole('status').textContent).toContain(powerStrings.saverTitle);
  });

  it('keeps its live region when the cards are suppressed, and says nothing then', async () => {
    native.powerStatus.mockResolvedValue({
      ignoringBatteryOptimizations: true,
      powerSaveMode: true,
      deviceIdleMode: false,
    });
    const view = render(<PowerNotice />);
    await act(async () => {});
    const region = screen.getByRole('status');
    expect(region.textContent).toContain(powerStrings.saverTitle);
    view.rerender(<PowerNotice suppressed />);
    expect(screen.getByRole('status')).toBe(region);
    expect(region.textContent).toBe('');
    expect(screen.queryByTestId('power-notice')).toBeNull();
  });

  it('stays quiet if the phone cannot say', async () => {
    native.powerStatus.mockRejectedValueOnce(new Error('unimplemented'));
    await renderNotice();
    expect(screen.queryByTestId('power-notice')).toBeNull();
  });
});
