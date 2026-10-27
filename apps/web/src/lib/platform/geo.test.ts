import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.resetModules();
  vi.doUnmock('@capacitor/core');
});

async function loadWith(native: boolean) {
  vi.doMock('@capacitor/core', () => ({
    Capacitor: { isNativePlatform: () => native },
    registerPlugin: () => ({}),
  }));
  return import('./geo');
}

describe('loadGeoProvider', () => {
  it('uses the browser API on the web', async () => {
    const { loadGeoProvider } = await loadWith(false);
    const { webGeo } = await import('./geo.web');
    expect(await loadGeoProvider()).toBe(webGeo);
  });

  it('uses the background-geolocation provider in the Android app', async () => {
    const { loadGeoProvider } = await loadWith(true);
    const { androidGeo } = await import('./geo.android');
    expect(await loadGeoProvider()).toBe(androidGeo);
  });
});

describe('webGeo', () => {
  it('maps watchPosition fixes and clears the watch on stop', async () => {
    const clearWatch = vi.fn();
    const watchPosition = vi.fn((success: PositionCallback) => {
      success({
        coords: { latitude: 51.46, longitude: -0.14, accuracy: 8 },
        timestamp: 1234,
      } as GeolocationPosition);
      return 7;
    });
    vi.stubGlobal('navigator', { geolocation: { watchPosition, clearWatch } });
    const { webGeo } = await import('./geo.web');
    const onPoint = vi.fn();
    const stop = await webGeo.watch({ background: true }, onPoint, vi.fn());
    expect(onPoint).toHaveBeenCalledWith({ lat: 51.46, lng: -0.14, t: 1234, accuracy: 8 });
    await stop();
    expect(clearWatch).toHaveBeenCalledWith(7);
    vi.unstubAllGlobals();
  });
});
