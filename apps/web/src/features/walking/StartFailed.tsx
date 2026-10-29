import { Capacitor } from '@capacitor/core';
import { useEffect, useRef } from 'react';
import { Screen } from '../../app/Screen';
import { OffleadNative } from '../../lib/platform/offleadNative';
import { Button } from '../../ui/Button';
import type { RecorderFailure } from './WalkRecorder';
import { walkingStrings as t } from './walkingStrings';

export interface StartFailedProps {
  failure: Exclude<RecorderFailure, 'save'>;
  onRetry: () => void;
  onBack: () => void;
}

/**
 * A walk that couldn't start: why, with Try again and Back. When the phone's Location switch
 * is off, the app offers its settings (and tries again on the way back); a browser can't open
 * them, so the web says where the switch is.
 */
export function StartFailed({ failure, onRetry, onBack }: StartFailedProps) {
  const native = Capacitor.isNativePlatform();
  const retry = useRef(onRetry);
  const backFromSettings = useRef<() => void>(undefined);
  useEffect(() => {
    retry.current = onRetry;
  });
  useEffect(
    () => () => {
      if (backFromSettings.current) {
        document.removeEventListener('visibilitychange', backFromSettings.current);
      }
    },
    [],
  );

  function openLocationSettings() {
    const back = () => {
      if (document.visibilityState !== 'visible') return;
      document.removeEventListener('visibilitychange', back);
      backFromSettings.current = undefined;
      retry.current();
    };
    OffleadNative.openLocationSettings().then(
      () => {
        if (backFromSettings.current) {
          document.removeEventListener('visibilitychange', backFromSettings.current);
        }
        backFromSettings.current = back;
        document.addEventListener('visibilitychange', back);
      },
      () => undefined, // no settings screen: Try again is still there
    );
  }

  const copy =
    failure === 'off'
      ? { title: t.locationOff.title, body: native ? t.locationOff.body : t.locationOff.bodyWeb }
      : failure === 'denied'
        ? t.denied
        : failure === 'storage'
          ? t.storage
          : t.unavailable;

  return (
    <main data-testid="walking-failed" data-failure={failure} className="min-h-dvh bg-bg text-text">
      <Screen insetTop className="flex flex-col gap-space-3">
        <h1 className="m-0 font-display text-display-l font-black">{copy.title}</h1>
        <p className="m-0 text-body">{copy.body}</p>
        <div className="flex flex-col gap-space-2">
          {failure === 'off' && native && (
            <Button onPress={openLocationSettings}>{t.locationOff.openSettings}</Button>
          )}
          <Button variant={failure === 'off' && native ? 'secondary' : 'primary'} onPress={onRetry}>
            {t.denied.retry}
          </Button>
          <Button variant="secondary" onPress={onBack}>
            {t.denied.back}
          </Button>
        </div>
      </Screen>
    </main>
  );
}
