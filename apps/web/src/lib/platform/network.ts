// Whether the phone can reach the internet. On the web: `navigator.onLine` and
// the `online` / `offline` events. In the Android app `navigator.onLine` is
// always true, so the app's own plugin answers instead (ConnectivityManager,
// with a captive Wi-Fi counting as offline). Never throws: if the plugin is
// unavailable the app assumes it is online and lets the request fail.
import { useSyncExternalStore } from 'react';
import { Capacitor } from '@capacitor/core';
import { OffleadNative } from './offleadNative';

type Listener = () => void;

const listeners = new Set<Listener>();
let nativeOnline = true;
let nativeStarted = false;

function emit(): void {
  for (const l of [...listeners]) l();
}

function setNative(online: boolean): void {
  if (online === nativeOnline) return;
  nativeOnline = online;
  emit();
}

function startNative(): void {
  if (nativeStarted) return;
  nativeStarted = true;
  try {
    // Listen first, then read, so a change between the two is not lost.
    void OffleadNative.addListener('networkChange', (s) => setNative(s.online)).catch(() => {});
    void OffleadNative.networkStatus().then(
      (s) => setNative(s.online),
      () => {},
    );
  } catch {
    // Plugin missing: stay optimistic.
  }
}

/** Whether the phone is online right now (synchronous; native is true until the plugin answers). */
export function isOnline(): boolean {
  if (Capacitor.isNativePlatform()) {
    startNative();
    return nativeOnline;
  }
  return typeof navigator === 'undefined' || navigator.onLine !== false;
}

/** Calls `listener` whenever connectivity may have changed. Returns an unsubscribe. */
export function subscribeOnline(listener: Listener): () => void {
  listeners.add(listener);
  let detach: (() => void) | undefined;
  if (Capacitor.isNativePlatform()) {
    startNative();
  } else if (typeof window !== 'undefined') {
    window.addEventListener('online', listener);
    window.addEventListener('offline', listener);
    detach = () => {
      window.removeEventListener('online', listener);
      window.removeEventListener('offline', listener);
    };
  }
  return () => {
    listeners.delete(listener);
    detach?.();
  };
}

/** Re-renders when connectivity changes. */
export function useOnline(): boolean {
  return useSyncExternalStore(subscribeOnline, isOnline, () => true);
}

/** Test seam: forget native state. */
export function resetNetworkForTests(): void {
  listeners.clear();
  nativeOnline = true;
  nativeStarted = false;
}
