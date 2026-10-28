// Picks the GeoProvider for the platform: the app's own walk recorder in the
// Android app (the only native platform; geo.android.ts), the browser API
// elsewhere.
// The Android module is a dynamic import, so the web bundle never carries it.
import { Capacitor } from '@capacitor/core';
import { webGeo } from './geo.web';
import type { GeoProvider, WalkJournal } from './types';

let provider: Promise<GeoProvider> | undefined;

export function loadGeoProvider(): Promise<GeoProvider> {
  provider ??= Capacitor.isNativePlatform()
    ? import('./geo.android').then((module) => module.androidGeo)
    : Promise.resolve(webGeo);
  return provider;
}

/** The platform's journal, or a no-op one on the web (no journals, nothing to read). */
const journal: WalkJournal = {
  list: async () => (await (await loadGeoProvider()).journal?.list()) ?? [],
  read: async (walkId, afterT) =>
    (await (await loadGeoProvider()).journal?.read(walkId, afterT)) ?? [],
  clear: async (walkId) => {
    await (await loadGeoProvider()).journal?.clear(walkId);
  },
};

/** The platform's GeoProvider; each call resolves the implementation first. */
export const geo: Required<GeoProvider> = {
  permission: async () => (await loadGeoProvider()).permission(),
  requestPermission: async () => (await loadGeoProvider()).requestPermission(),
  currentPosition: async () => (await loadGeoProvider()).currentPosition(),
  watch: async (options, onPoint, onError) =>
    (await loadGeoProvider()).watch(options, onPoint, onError),
  journal,
  updateNotification: async (title, text, pausedMs, paused) => {
    await (await loadGeoProvider()).updateNotification?.(title, text, pausedMs, paused);
  },
  recordingStatus: async () =>
    (await (await loadGeoProvider()).recordingStatus?.()) ?? { recording: false },
  locationEnabled: async () => (await (await loadGeoProvider()).locationEnabled?.()) ?? true,
};
