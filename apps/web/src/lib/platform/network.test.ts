// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { native, addListener, networkStatus } = vi.hoisted(() => ({
  native: vi.fn(() => false),
  addListener: vi.fn(),
  networkStatus: vi.fn(),
}));
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: native },
  registerPlugin: () => ({}),
}));
vi.mock('./offleadNative', () => ({ OffleadNative: { addListener, networkStatus } }));

import { isOnline, resetNetworkForTests, subscribeOnline, useOnline } from './network';

type Handler = (s: { online: boolean; validated: boolean }) => void;
let handler: Handler | undefined;
let navigatorOnLine: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  resetNetworkForTests();
  handler = undefined;
  native.mockReturnValue(false);
  addListener.mockImplementation((_event: string, h: Handler) => {
    handler = h;
    return Promise.resolve({ remove: () => Promise.resolve() });
  });
  networkStatus.mockResolvedValue({ online: true, validated: true });
  navigatorOnLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
});

afterEach(() => {
  vi.clearAllMocks();
  navigatorOnLine.mockRestore();
});

describe('network (web)', () => {
  it('reads navigator.onLine and never touches the plugin', () => {
    expect(isOnline()).toBe(true);
    navigatorOnLine.mockReturnValue(false);
    expect(isOnline()).toBe(false);
    expect(networkStatus).not.toHaveBeenCalled();
  });

  it('follows the online and offline events', () => {
    const { result, unmount } = renderHook(() => useOnline());
    expect(result.current).toBe(true);
    act(() => {
      navigatorOnLine.mockReturnValue(false);
      window.dispatchEvent(new Event('offline'));
    });
    expect(result.current).toBe(false);
    act(() => {
      navigatorOnLine.mockReturnValue(true);
      window.dispatchEvent(new Event('online'));
    });
    expect(result.current).toBe(true);
    unmount();
  });

  it('stops listening after unsubscribe', () => {
    const l = vi.fn();
    const off = subscribeOnline(l);
    off();
    window.dispatchEvent(new Event('offline'));
    expect(l).not.toHaveBeenCalled();
  });
});

describe('network (Android)', () => {
  beforeEach(() => native.mockReturnValue(true));

  it('ignores navigator.onLine and uses the plugin status', async () => {
    navigatorOnLine.mockReturnValue(true);
    networkStatus.mockResolvedValue({ online: false, validated: false });
    expect(isOnline()).toBe(true); // optimistic until the plugin answers
    await vi.waitFor(() => expect(isOnline()).toBe(false));
  });

  it('treats a captive Wi-Fi (not validated) as offline when the plugin says so', async () => {
    networkStatus.mockResolvedValue({ online: false, validated: false });
    const l = vi.fn();
    subscribeOnline(l);
    await vi.waitFor(() => expect(l).toHaveBeenCalled());
    expect(isOnline()).toBe(false);
  });

  it('follows networkChange events and notifies hook users', async () => {
    const { result } = renderHook(() => useOnline());
    await vi.waitFor(() => expect(handler).toBeDefined());
    act(() => handler?.({ online: false, validated: false }));
    expect(result.current).toBe(false);
    act(() => handler?.({ online: true, validated: true }));
    expect(result.current).toBe(true);
  });

  it('stays online if the plugin is unavailable', async () => {
    networkStatus.mockRejectedValue(new Error('not implemented'));
    addListener.mockRejectedValue(new Error('not implemented'));
    expect(isOnline()).toBe(true);
    await Promise.resolve();
    expect(isOnline()).toBe(true);
  });
});
