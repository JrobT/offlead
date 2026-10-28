// Picks the ShareProvider for the platform: Instagram Stories, the system
// share sheet and Pictures in the Android app (share.android.ts); the Web
// Share API or a download in the browser (share.web.ts).
// The Android module is a dynamic import, so the web bundle never carries it.
import { Capacitor } from '@capacitor/core';
import { webShare } from './share.web';
import type { ShareProvider } from './types';

let provider: Promise<ShareProvider> | undefined;

export function loadShareProvider(): Promise<ShareProvider> {
  provider ??=
    Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android'
      ? import('./share.android').then((module) => module.androidShare)
      : Promise.resolve(webShare);
  return provider;
}
