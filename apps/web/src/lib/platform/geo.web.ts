// GeoProvider for browsers. The web can't record with the screen off
// (SPEC F5), so `background` is ignored here; the wake lock and the notice
// explaining the limit arrive with the walking screen (T12).
import type { TrackPoint } from '@offlead/core';
import { GeoError } from './geoError';
import type { GeoPermission, GeoProvider } from './types';

const HIGH_ACCURACY: PositionOptions = { enableHighAccuracy: true, maximumAge: 0 };
const FIX_TIMEOUT_MS = 20_000;

function toTrackPoint(position: GeolocationPosition): TrackPoint {
  return {
    lat: position.coords.latitude,
    lng: position.coords.longitude,
    t: position.timestamp,
    accuracy: position.coords.accuracy,
  };
}

function toGeoError(error: GeolocationPositionError): GeoError {
  // Browsers often leave `message` empty, so each code gets a fallback.
  if (error.code === error.PERMISSION_DENIED) {
    return new GeoError('denied', error.message || 'Location not allowed.');
  }
  if (error.code === error.TIMEOUT)
    return new GeoError('timeout', error.message || 'No fix in time.');
  return new GeoError('unavailable', error.message || 'Location unavailable.');
}

function hasGeolocation(): boolean {
  return typeof navigator !== 'undefined' && 'geolocation' in navigator;
}

async function permission(): Promise<GeoPermission> {
  if (!hasGeolocation()) return 'denied';
  try {
    const status = await navigator.permissions.query({ name: 'geolocation' });
    return status.state;
  } catch {
    return 'prompt';
  }
}

function currentPosition(): Promise<TrackPoint> {
  if (!hasGeolocation()) return Promise.reject(new GeoError('unavailable', 'No geolocation.'));
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      (position) => resolve(toTrackPoint(position)),
      (error) => reject(toGeoError(error)),
      { ...HIGH_ACCURACY, timeout: FIX_TIMEOUT_MS },
    );
  });
}

async function requestPermission(): Promise<GeoPermission> {
  // Browsers only prompt when a position is actually requested.
  try {
    await currentPosition();
    return 'granted';
  } catch (error) {
    if (error instanceof GeoError && error.code === 'denied') return 'denied';
    return permission();
  }
}

export const webGeo: GeoProvider = {
  permission,
  requestPermission,
  currentPosition,
  async watch(_options, onPoint, onError) {
    if (!hasGeolocation()) throw new GeoError('unavailable', 'No geolocation.');
    const id = navigator.geolocation.watchPosition(
      (position) => onPoint(toTrackPoint(position)),
      (error) => onError(toGeoError(error)),
      HIGH_ACCURACY,
    );
    return async () => navigator.geolocation.clearWatch(id);
  },
};
