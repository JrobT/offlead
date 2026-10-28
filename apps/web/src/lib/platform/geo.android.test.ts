import type { TrackPoint } from '@offlead/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GeoError } from './geoError';
import type { RecorderFix, RecorderStatus } from './walkRecorder';

const idle: RecorderStatus = {
  recording: false,
  resumed: false,
  background: false,
  startedAt: 0,
  fixes: 0,
  distanceM: 0,
  journaled: 0,
  journalFailed: false,
};
const recordingStatus = (walkId: string): RecorderStatus => ({
  ...idle,
  recording: true,
  walkId,
  background: true,
  startedAt: 1,
});

const recorder = {
  checkPermissions: vi.fn(async () => ({ location: 'granted' })),
  requestPermissions: vi.fn(async () => ({ location: 'granted' })),
  start: vi.fn<(options: Record<string, unknown>) => Promise<RecorderStatus>>(async () =>
    recordingStatus('w'),
  ),
  stop: vi.fn(async () => idle),
  status: vi.fn(async () => idle),
  updateNotification: vi.fn<(options: { title: string; text: string }) => Promise<void>>(
    async () => {},
  ),
  currentPosition: vi.fn<(options: { timeoutMs: number }) => Promise<TrackPoint>>(),
};
const native = {
  notificationPermission: vi.fn(async () => ({ notifications: 'prompt', enabled: true })),
  requestNotificationPermission: vi.fn(async () => ({ notifications: 'granted', enabled: true })),
  journalList: vi.fn(async () => ({ walkIds: [] as string[] })),
  journalRead: vi.fn<
    (options: { walkId: string; afterT?: number }) => Promise<{ points: unknown[] }>
  >(async () => ({ points: [] })),
  journalClear: vi.fn<(options: { walkId: string }) => Promise<{ deleted: boolean }>>(async () => ({
    deleted: true,
  })),
  locationEnabled: vi.fn(async () => ({ enabled: true })),
};

vi.mock('@capacitor/core', () => ({
  registerPlugin: (name: string) => (name === 'WalkRecorder' ? recorder : native),
}));

const { androidGeo } = await import('./geo.android');
const { FIX_EVENT, AVAILABILITY_EVENT } = await import('./walkRecorder');

const point = (t: number, accuracy = 4): TrackPoint => ({
  lat: 51.4595 + (t % 1_000_000) / 1e9,
  lng: -0.1416,
  t,
  accuracy,
});
const fix = (n: number, t = 1_700_000_000_000 + n * 1000): RecorderFix => ({ ...point(t), n });

function sendFix(value: unknown) {
  window.dispatchEvent(Object.assign(new Event(FIX_EVENT), { fixes: [value] }));
}
/** The recorder's screen-off delivery: several fixes in one event (review S13). */
function sendFixes(values: unknown[]) {
  window.dispatchEvent(Object.assign(new Event(FIX_EVENT), { fixes: values }));
}
function sendAvailability(available: boolean, locationEnabled: boolean) {
  window.dispatchEvent(
    Object.assign(new Event(AVAILABILITY_EVENT), { available, locationEnabled }),
  );
}
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const ts = (points: TrackPoint[]) => points.map((p) => p.t);

beforeEach(() => {
  vi.clearAllMocks();
});

describe('androidGeo.watch', () => {
  let stop: (() => Promise<void>) | undefined;
  afterEach(async () => {
    await stop?.();
    stop = undefined;
  });

  it('starts the recorder with the walk id and notification, and maps live fixes', async () => {
    const points: TrackPoint[] = [];
    stop = await androidGeo.watch(
      {
        background: true,
        walkId: 'walk-1',
        notificationTitle: 'Walking',
        notificationText: '{distance}',
      },
      (p) => points.push(p),
      vi.fn(),
    );

    expect(native.requestNotificationPermission).toHaveBeenCalledOnce();
    expect(recorder.start).toHaveBeenCalledExactlyOnceWith({
      walkId: 'walk-1',
      background: true,
      title: 'Walking',
      text: '{distance}',
    });

    sendFix(fix(1));
    expect(points).toEqual([point(1_700_000_001_000)]);
    expect(points[0]).not.toHaveProperty('n');
  });

  it('drops invalid fixes and repeats', async () => {
    const onPoint = vi.fn();
    stop = await androidGeo.watch({ background: true, walkId: 'walk-2' }, onPoint, vi.fn());
    sendFix(fix(1));
    sendFix(fix(1)); // the same fix twice
    sendFix({ ...fix(2), lat: Number.NaN });
    sendFix({ ...fix(3), accuracy: -1 });
    sendFix(undefined);
    expect(onPoint).toHaveBeenCalledOnce();
  });

  it('replays missed fixes from the journal, in order, before newer live ones', async () => {
    const points: TrackPoint[] = [];
    stop = await androidGeo.watch(
      { background: true, walkId: 'walk-3' },
      (p) => points.push(p),
      vi.fn(),
    );
    let release!: () => void;
    native.journalRead.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () =>
            // File order isn't trusted: sorted by time, invalid lines dropped.
            resolve({ points: [fix(3), fix(1), fix(2), { lat: 'x' }, fix(4), fix(5)] });
        }),
    );

    sendFix(fix(1));
    sendFix(fix(5)); // 2–4 never reached the page
    sendFix(fix(6)); // arrives while the journal is being read
    // Only what the page doesn't have yet crosses the bridge (S12).
    expect(native.journalRead).toHaveBeenCalledExactlyOnceWith({
      walkId: 'walk-3',
      afterT: fix(1).t,
    });
    expect(ts(points)).toEqual([fix(1).t]);

    release();
    await flush();
    expect(ts(points)).toEqual([1, 2, 3, 4, 5, 6].map((n) => fix(n).t));
  });

  it('takes a batch of fixes sent with the screen off, in order (S13)', async () => {
    const points: TrackPoint[] = [];
    stop = await androidGeo.watch(
      { background: true, walkId: 'walk-10' },
      (p) => points.push(p),
      vi.fn(),
    );
    sendFix(fix(1));
    sendFixes([fix(2), fix(3), fix(4)]);
    expect(ts(points)).toEqual([1, 2, 3, 4].map((n) => fix(n).t));
    expect(native.journalRead).not.toHaveBeenCalled();
  });

  it('a screen-on read right after a replay started is left to the replay (S12)', async () => {
    stop = await androidGeo.watch({ background: true, walkId: 'walk-11' }, vi.fn(), vi.fn());
    sendFix(fix(1));
    sendFix(fix(5)); // a replay starts
    expect(native.journalRead).toHaveBeenCalledOnce();
    expect(await androidGeo.journal!.read('walk-11', fix(1).t)).toEqual([]);
    expect(native.journalRead).toHaveBeenCalledOnce();
    // A full read (the finish) always reads.
    await androidGeo.journal!.read('walk-11');
    expect(native.journalRead).toHaveBeenCalledTimes(2);
  });

  it('carries on with live fixes if the journal cannot be read', async () => {
    const points: TrackPoint[] = [];
    stop = await androidGeo.watch(
      { background: true, walkId: 'walk-4' },
      (p) => points.push(p),
      vi.fn(),
    );
    native.journalRead.mockRejectedValueOnce(new Error('gone'));
    sendFix(fix(1));
    sendFix(fix(4));
    await flush();
    expect(ts(points)).toEqual([fix(1).t, fix(4).t]);
  });

  it('does not replay without a walk id (no journal)', async () => {
    const onPoint = vi.fn();
    stop = await androidGeo.watch({ background: false }, onPoint, vi.fn());
    sendFix(fix(1));
    sendFix(fix(9));
    expect(native.journalRead).not.toHaveBeenCalled();
    expect(onPoint).toHaveBeenCalledTimes(2);
    expect(native.requestNotificationPermission).not.toHaveBeenCalled();
  });

  it('reports Location switched off, but not a passing loss of signal', async () => {
    const onError = vi.fn();
    stop = await androidGeo.watch({ background: true, walkId: 'walk-5' }, vi.fn(), onError);
    sendAvailability(false, true); // under a bridge: no fix for a while
    expect(onError).not.toHaveBeenCalled();
    sendAvailability(false, false);
    expect(onError).toHaveBeenCalledOnce();
    expect(onError.mock.calls[0]![0]).toBeInstanceOf(GeoError);
    expect(onError.mock.calls[0]![0].code).toBe('off');
  });

  it('lets a failed stop be retried, and ignores fixes after a stop', async () => {
    const onPoint = vi.fn();
    const stopWatch = await androidGeo.watch(
      { background: true, walkId: 'walk-6' },
      onPoint,
      vi.fn(),
    );
    recorder.stop.mockRejectedValueOnce(new Error('bridge busy'));

    await expect(stopWatch()).rejects.toThrow('bridge busy');
    sendFix(fix(1)); // still watching after a failed stop
    expect(onPoint).toHaveBeenCalledTimes(1);

    await stopWatch();
    await stopWatch();
    expect(recorder.stop).toHaveBeenCalledTimes(2);
    sendFix(fix(2)); // late delivery after a successful stop
    expect(onPoint).toHaveBeenCalledTimes(1);
  });

  it('after a failed stop, clearing the journal stops the recording itself (S6)', async () => {
    const stopWatch = await androidGeo.watch(
      { background: true, walkId: 'walk-9' },
      vi.fn(),
      vi.fn(),
    );
    recorder.stop.mockRejectedValueOnce(new Error('timed out'));
    await expect(stopWatch()).rejects.toThrow('timed out');
    recorder.status.mockResolvedValueOnce(recordingStatus('walk-9'));
    await androidGeo.journal!.clear('walk-9');
    expect(recorder.status).toHaveBeenCalledOnce();
    expect(recorder.stop).toHaveBeenCalledTimes(2);
    expect(native.journalClear).toHaveBeenCalledWith({ walkId: 'walk-9' });
  });

  it('shares one stop between concurrent calls', async () => {
    const stopWatch = await androidGeo.watch({ background: false }, vi.fn(), vi.fn());
    await Promise.all([stopWatch(), stopWatch()]);
    expect(recorder.stop).toHaveBeenCalledOnce();
  });

  it('asks for location first, and refuses as denied', async () => {
    recorder.checkPermissions.mockResolvedValueOnce({ location: 'prompt' });
    recorder.requestPermissions.mockResolvedValueOnce({ location: 'denied' });
    const failed = androidGeo.watch({ background: true, walkId: 'walk-7' }, vi.fn(), vi.fn());
    await expect(failed).rejects.toMatchObject({ name: 'GeoError', code: 'denied' });
    expect(recorder.start).not.toHaveBeenCalled();
  });

  it('maps a failed start and stops listening', async () => {
    recorder.start.mockRejectedValueOnce(
      Object.assign(new Error('Location is switched off.'), { code: 'LOCATION_OFF' }),
    );
    const onPoint = vi.fn();
    const failed = androidGeo.watch({ background: true, walkId: 'walk-8' }, onPoint, vi.fn());
    await expect(failed).rejects.toMatchObject({ code: 'off' });
    sendFix(fix(1));
    expect(onPoint).not.toHaveBeenCalled();
  });
});

describe('androidGeo.journal', () => {
  it('lists the walks with a journal', async () => {
    native.journalList.mockResolvedValueOnce({ walkIds: ['a', 'b'] });
    expect(await androidGeo.journal!.list()).toEqual(['a', 'b']);
  });

  it('reads valid points, sorted by time, without extra fields', async () => {
    native.journalRead.mockResolvedValueOnce({ points: [fix(2), null, fix(1)] });
    expect(await androidGeo.journal!.read('a')).toEqual([fix(1).t, fix(2).t].map((t) => point(t)));
    expect(native.journalRead).toHaveBeenCalledWith({ walkId: 'a' });
  });

  it('reads only the points after a time when asked (S12)', async () => {
    await androidGeo.journal!.read('a', 1234);
    expect(native.journalRead).toHaveBeenCalledWith({ walkId: 'a', afterT: 1234 });
  });

  it('stops a recording nobody is watching before clearing its journal', async () => {
    recorder.status.mockResolvedValueOnce(recordingStatus('orphaned'));
    await androidGeo.journal!.clear('orphaned');
    expect(recorder.stop).toHaveBeenCalledOnce();
    expect(native.journalClear).toHaveBeenCalledExactlyOnceWith({ walkId: 'orphaned' });
    expect(recorder.stop.mock.invocationCallOrder[0]!).toBeLessThan(
      native.journalClear.mock.invocationCallOrder[0]!,
    );
  });

  it('leaves another walk recording', async () => {
    recorder.status.mockResolvedValueOnce(recordingStatus('current'));
    await androidGeo.journal!.clear('old');
    expect(recorder.stop).not.toHaveBeenCalled();
    expect(native.journalClear).toHaveBeenCalledExactlyOnceWith({ walkId: 'old' });
  });

  it('keeps recording a watched walk: clearing only empties its journal', async () => {
    const stop = await androidGeo.watch({ background: true, walkId: 'watched' }, vi.fn(), vi.fn());
    await androidGeo.journal!.clear('watched');
    expect(recorder.status).not.toHaveBeenCalled();
    expect(recorder.stop).not.toHaveBeenCalled();
    expect(native.journalClear).toHaveBeenCalledOnce();
    await stop();

    // Once the watch has stopped, the walk is no longer attached.
    recorder.status.mockResolvedValueOnce(idle);
    await androidGeo.journal!.clear('watched');
    expect(recorder.status).toHaveBeenCalledOnce();
  });
});

describe('androidGeo.updateNotification', () => {
  it('hands the templates to the recorder', async () => {
    await androidGeo.updateNotification!('Walk paused', 'Tap to go back to your walk.');
    expect(recorder.updateNotification).toHaveBeenCalledExactlyOnceWith({
      title: 'Walk paused',
      text: 'Tap to go back to your walk.',
    });
  });
});

describe('androidGeo.recordingStatus and locationEnabled', () => {
  it('says which walk the native recorder is recording, if any', async () => {
    expect(await androidGeo.recordingStatus!()).toEqual({ recording: false });
    recorder.status.mockResolvedValueOnce(recordingStatus('w1'));
    expect(await androidGeo.recordingStatus!()).toEqual({ recording: true, walkId: 'w1' });
  });

  it('reads the phone’s Location switch', async () => {
    expect(await androidGeo.locationEnabled!()).toBe(true);
    native.locationEnabled.mockResolvedValueOnce({ enabled: false });
    expect(await androidGeo.locationEnabled!()).toBe(false);
  });
});

describe('androidGeo permissions', () => {
  it('maps prompt-with-rationale to prompt', async () => {
    recorder.checkPermissions.mockResolvedValueOnce({ location: 'prompt-with-rationale' });
    expect(await androidGeo.permission()).toBe('prompt');
  });

  it('asks for notifications once location is granted', async () => {
    expect(await androidGeo.requestPermission()).toBe('granted');
    expect(recorder.requestPermissions).toHaveBeenCalledWith({ permissions: ['location'] });
    expect(native.requestNotificationPermission).toHaveBeenCalledOnce();
  });
});

describe('androidGeo.currentPosition', () => {
  it('resolves with a fresh fix', async () => {
    recorder.currentPosition.mockResolvedValueOnce(point(5));
    await expect(androidGeo.currentPosition()).resolves.toEqual(point(5));
    expect(recorder.currentPosition).toHaveBeenCalledWith({ timeoutMs: 20_000 });
  });

  it.each([
    ['NOT_AUTHORIZED', 'denied'],
    ['LOCATION_OFF', 'off'],
    ['TIMEOUT', 'timeout'],
    [undefined, 'failed'],
  ])('maps the recorder error %s to %s', async (code, expected) => {
    recorder.currentPosition.mockRejectedValueOnce(Object.assign(new Error('no'), { code }));
    await expect(androidGeo.currentPosition()).rejects.toMatchObject({ code: expected });
  });
});
