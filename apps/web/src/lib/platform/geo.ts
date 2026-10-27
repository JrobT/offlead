// Picks the GeoProvider for the platform: the background-geolocation plugin
// in the Android app (the only native platform), the browser API elsewhere.
// The Android module is a dynamic import, so the web bundle never carries it.
import { Capacitor } from '@capacitor/core';
import { webGeo } from './geo.web';
import type { GeoProvider } from './types';

let provider: Promise<GeoProvider> | undefined;

export function loadGeoProvider(): Promise<GeoProvider> {
  provider ??= Capacitor.isNativePlatform()
    ? import('./geo.android').then((module) => module.androidGeo)
    : Promise.resolve(webGeo);
  return provider;
}

/** The platform's GeoProvider; each call resolves the implementation first. */
export const geo: GeoProvider = {
  permission: async () => (await loadGeoProvider()).permission(),
  requestPermission: async () => (await loadGeoProvider()).requestPermission(),
  currentPosition: async () => (await loadGeoProvider()).currentPosition(),
  watch: async (options, onPoint, onError) =>
    (await loadGeoProvider()).watch(options, onPoint, onError),
};
