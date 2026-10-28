import { Capacitor } from '@capacitor/core';
import { useEffect, useState } from 'react';

export type WakeLockState = 'unsupported' | 'held' | 'waiting' | 'off';

interface WakeLockSentinelLike {
  release(): Promise<void>;
  addEventListener(type: 'release', listener: () => void): void;
}

interface WakeLockApi {
  request(type: 'screen'): Promise<WakeLockSentinelLike>;
}

function wakeLockApi(): WakeLockApi | undefined {
  if (typeof navigator === 'undefined') return undefined;
  return (navigator as unknown as { wakeLock?: WakeLockApi }).wakeLock;
}

/**
 * Keeps the screen awake while `active` (the web can't record with the screen
 * off, SPEC F5). The browser drops the lock when the page is hidden, so it is
 * asked for again when the page is visible. On Android the foreground service
 * does the recording, so nothing is requested there.
 */
export function useWakeLock(active: boolean): WakeLockState {
  const [held, setHeld] = useState<'held' | 'waiting'>('waiting');
  const api = wakeLockApi();
  const wanted = active && !Capacitor.isNativePlatform();

  useEffect(() => {
    if (!wanted || !api) return;
    let cancelled = false;
    let sentinel: WakeLockSentinelLike | undefined;
    const acquire = async () => {
      if (cancelled || document.visibilityState !== 'visible' || sentinel) return;
      try {
        const lock = await api.request('screen');
        if (cancelled) {
          void lock.release();
          return;
        }
        sentinel = lock;
        setHeld('held');
        lock.addEventListener('release', () => {
          if (sentinel === lock) sentinel = undefined;
          if (!cancelled) setHeld('waiting');
        });
      } catch {
        // Refused (battery saver, no permission): the notice already tells the walker.
        if (!cancelled) setHeld('waiting');
      }
    };
    const onVisible = () => void acquire();
    document.addEventListener('visibilitychange', onVisible);
    void acquire();
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisible);
      void sentinel?.release().catch(() => {});
    };
  }, [wanted, api]);

  if (!wanted) return 'off';
  return api ? held : 'unsupported';
}
