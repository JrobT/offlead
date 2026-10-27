import type { CallbackError, Location } from '@capacitor-community/background-geolocation';
import type { TrackPoint } from '@offlead/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GeoError } from './geoError';

type Callback = (location?: Location, error?: CallbackError) => void;

const bg = {
  addWatcher: vi.fn<(options: Record<string, unknown>, callback: Callback) => Promise<string>>(),
  removeWatcher: vi.fn<(options: { id: string }) => Promise<void>>(async () => {}),
  checkPermissions: vi.fn(async () => ({ location: 'prompt-with-rationale' })),
  requestPermissions: vi.fn(async () => ({ location: 'granted' })),
};
const native = {
  notificationPermission: vi.fn(async () => ({ notifications: 'prompt', enabled: true })),
  requestNotificationPermission: vi.fn(async () => ({ notifications: 'granted', enabled: true })),
};

vi.mock('@capacitor/core', () => ({
  registerPlugin: (name: string) => (name === 'BackgroundGeolocation' ? bg : native),
}));

const { androidGeo, DEFAULT_NOTIFICATION_TITLE } = await import('./geo.android');

const fix: Location = {
  latitude: 51.4595,
  longitude: -0.1416,
  accuracy: 4,
  altitude: null,
  altitudeAccuracy: null,
  simulated: true,
  bearing: null,
  speed: 1.2,
  time: 1_700_000_000_000,
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe('androidGeo.watch', () => {
  it('starts a background watcher with the recording notification and maps fixes', async () => {
    let callback: Callback | undefined;
    bg.addWatcher.mockImplementation(async (_options, cb) => {
      callback = cb;
      return 'w1';
    });
    const points: TrackPoint[] = [];
    const stop = await androidGeo.watch({ background: true }, (p) => points.push(p), vi.fn());

    expect(native.requestNotificationPermission).toHaveBeenCalledOnce();
    expect(bg.addWatcher.mock.calls[0]![0]).toMatchObject({
      backgroundTitle: DEFAULT_NOTIFICATION_TITLE,
      requestPermissions: true,
      stale: false,
      distanceFilter: 0,
    });
    expect(bg.addWatcher.mock.calls[0]![0].backgroundMessage).toEqual(expect.any(String));

    callback!(fix);
    expect(points).toEqual([{ lat: 51.4595, lng: -0.1416, t: 1_700_000_000_000, accuracy: 4 }]);

    await stop();
    await stop();
    expect(bg.removeWatcher).toHaveBeenCalledExactlyOnceWith({ id: 'w1' });
  });

  it('lets a failed stop be retried, and ignores fixes after a stop', async () => {
    let callback: Callback | undefined;
    bg.addWatcher.mockImplementation(async (_options, cb) => {
      callback = cb;
      return 'w6';
    });
    bg.removeWatcher.mockRejectedValueOnce(new Error('bridge busy'));
    const onPoint = vi.fn();
    const stop = await androidGeo.watch({ background: true }, onPoint, vi.fn());

    await expect(stop()).rejects.toThrow('bridge busy');
    callback!(fix); // still watching after a failed stop
    expect(onPoint).toHaveBeenCalledTimes(1);

    await stop();
    expect(bg.removeWatcher).toHaveBeenCalledTimes(2);
    callback!(fix); // late delivery after a successful stop
    expect(onPoint).toHaveBeenCalledTimes(1);
  });

  it('shares one removeWatcher between concurrent stops', async () => {
    bg.addWatcher.mockResolvedValue('w7');
    const stop = await androidGeo.watch({ background: false }, vi.fn(), vi.fn());
    await Promise.all([stop(), stop()]);
    expect(bg.removeWatcher).toHaveBeenCalledOnce();
  });

  it('leaves the notification off for a foreground watcher', async () => {
    bg.addWatcher.mockResolvedValue('w2');
    await androidGeo.watch({ background: false }, vi.fn(), vi.fn());
    expect(bg.addWatcher.mock.calls[0]![0]).not.toHaveProperty('backgroundMessage');
    expect(native.requestNotificationPermission).not.toHaveBeenCalled();
  });

  it('retries while the plugin service is still binding', async () => {
    bg.addWatcher
      .mockRejectedValueOnce(new Error('Service not running.'))
      .mockRejectedValueOnce(new Error('Service not running.'))
      .mockResolvedValue('w3');
    await androidGeo.watch({ background: false }, vi.fn(), vi.fn());
    expect(bg.addWatcher).toHaveBeenCalledTimes(3);
  });

  it('reports a refused permission as a denied GeoError', async () => {
    bg.addWatcher.mockImplementation(async (_options, cb) => {
      cb(
        undefined,
        Object.assign(new Error('User denied location permission'), { code: 'NOT_AUTHORIZED' }),
      );
      return 'w4';
    });
    const onError = vi.fn();
    await androidGeo.watch({ background: true }, vi.fn(), onError);
    expect(onError.mock.calls[0]![0]).toBeInstanceOf(GeoError);
    expect(onError.mock.calls[0]![0].code).toBe('denied');
  });
});

describe('androidGeo permissions', () => {
  it('maps prompt-with-rationale to prompt', async () => {
    expect(await androidGeo.permission()).toBe('prompt');
  });

  it('asks for notifications once location is granted', async () => {
    expect(await androidGeo.requestPermission()).toBe('granted');
    expect(bg.requestPermissions).toHaveBeenCalledWith({ permissions: ['location'] });
    expect(native.requestNotificationPermission).toHaveBeenCalledOnce();
  });
});

describe('androidGeo.currentPosition', () => {
  it('resolves with the first fix and removes its watcher', async () => {
    bg.addWatcher.mockImplementation(async (_options, cb) => {
      setTimeout(() => cb(fix), 0);
      return 'w5';
    });
    await expect(androidGeo.currentPosition()).resolves.toMatchObject({ lat: 51.4595 });
    expect(bg.removeWatcher).toHaveBeenCalledWith({ id: 'w5' });
  });
});
