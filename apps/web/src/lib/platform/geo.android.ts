// GeoProvider for the Android app, on @capacitor-community/background-geolocation.
// With `background: true` the plugin promotes its service to a foreground
// service of type "location" (shown as a notification), which keeps fixes
// coming with the screen off on the "while in use" grant alone; the app never
// asks for ACCESS_BACKGROUND_LOCATION. Loaded only on native (see geo.ts).
//
// The plugin ships types only; its runtime is Capacitor's registerPlugin proxy.
import type {
  BackgroundGeolocationPlugin,
  CallbackError,
  Location,
  WatcherOptions,
} from '@capacitor-community/background-geolocation';
import { registerPlugin, type PermissionState } from '@capacitor/core';
import type { TrackPoint } from '@offlead/core';
import { GeoError } from './geoError';
import { OffleadNative } from './offleadNative';
import type { GeoPermission, GeoProvider } from './types';

/** Capacitor gives every plugin these for its declared permission aliases; the plugin's types omit them. */
interface BackgroundGeolocationBridge extends BackgroundGeolocationPlugin {
  checkPermissions(): Promise<{ location: PermissionState }>;
  requestPermissions(options?: {
    permissions: 'location'[];
  }): Promise<{ location: PermissionState }>;
}

const BackgroundGeolocation = registerPlugin<BackgroundGeolocationBridge>('BackgroundGeolocation');

export const DEFAULT_NOTIFICATION_TITLE = 'Offlead is recording your walk';
export const DEFAULT_NOTIFICATION_TEXT = 'Tap to go back to your walk.';

const FIX_TIMEOUT_MS = 20_000;
/** The plugin binds its service when the app starts; calls made before that fail with this. */
const SERVICE_NOT_RUNNING = 'Service not running';
const SERVICE_RETRIES = 20;
const SERVICE_RETRY_MS = 250;

function toPermission(state: PermissionState): GeoPermission {
  if (state === 'granted') return 'granted';
  if (state === 'denied') return 'denied';
  return 'prompt';
}

function toTrackPoint(location: Location): TrackPoint {
  return {
    lat: location.latitude,
    lng: location.longitude,
    t: location.time ?? Date.now(),
    // The plugin sends null when a fix has no accuracy; treat it as useless.
    accuracy: location.accuracy ?? Number.MAX_SAFE_INTEGER,
  };
}

function toGeoError(error: unknown): GeoError {
  if (error instanceof GeoError) return error;
  const { code, message } = (error ?? {}) as Partial<CallbackError>;
  if (code === 'NOT_AUTHORIZED') {
    // The plugin uses one code for both; the message says which ("Location services disabled.").
    if (message && LOCATION_OFF.test(message)) return new GeoError('off', message);
    return new GeoError('denied', message ?? 'Location not allowed.');
  }
  return new GeoError('failed', message ?? String(error));
}

/** The plugin's message when the phone's Location switch is off. */
const LOCATION_OFF = /services disabled/i;

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function addWatcher(
  options: WatcherOptions,
  callback: (location?: Location, error?: CallbackError) => void,
): Promise<string> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await BackgroundGeolocation.addWatcher(options, callback);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (attempt >= SERVICE_RETRIES || !message.includes(SERVICE_NOT_RUNNING))
        throw toGeoError(error);
      await delay(SERVICE_RETRY_MS);
    }
  }
}

/** Android 13+: the recording notification needs its own permission. Best effort. */
async function ensureNotificationPermission(): Promise<void> {
  try {
    const state = await OffleadNative.notificationPermission();
    if (state.notifications !== 'granted' && state.notifications !== 'denied') {
      await OffleadNative.requestNotificationPermission();
    }
  } catch {
    // Without it the service still records; only the notification is hidden.
  }
}

/** True only when the phone says Location is off; any doubt reads as "on". */
async function locationIsOff(): Promise<boolean> {
  try {
    return !(await OffleadNative.locationEnabled()).enabled;
  } catch {
    return false;
  }
}

export const androidGeo: GeoProvider = {
  async permission() {
    const { location } = await BackgroundGeolocation.checkPermissions();
    return toPermission(location);
  },

  async requestPermission() {
    const { location } = await BackgroundGeolocation.requestPermissions({
      permissions: ['location'],
    });
    const result = toPermission(location);
    if (result === 'granted') await ensureNotificationPermission();
    return result;
  },

  currentPosition() {
    return new Promise<TrackPoint>((resolve, reject) => {
      let watcherId: string | undefined;
      let settled = false;
      const settle = (finish: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (watcherId) void BackgroundGeolocation.removeWatcher({ id: watcherId });
        finish();
      };
      const timer = setTimeout(() => {
        // The plugin only checks the Location switch before the first grant, so a first run
        // with Location off ends here. Ask the phone, so the message can say so.
        void locationIsOff().then((off) =>
          settle(() =>
            reject(
              off
                ? new GeoError('off', 'Location is switched off.')
                : new GeoError('timeout', 'No location fix yet.'),
            ),
          ),
        );
      }, FIX_TIMEOUT_MS);
      addWatcher({ requestPermissions: true, stale: false }, (location, error) => {
        if (error) settle(() => reject(toGeoError(error)));
        else if (location) settle(() => resolve(toTrackPoint(location)));
      }).then(
        (id) => {
          watcherId = id;
          if (settled) void BackgroundGeolocation.removeWatcher({ id });
        },
        (error: unknown) => settle(() => reject(toGeoError(error))),
      );
    });
  },

  async watch(options, onPoint, onError) {
    if (options.background) await ensureNotificationPermission();
    // Set only once removeWatcher has succeeded, so a failed stop can be retried.
    let stopped = false;
    let stopping: Promise<void> | undefined;
    const id = await addWatcher(
      {
        ...(options.background
          ? {
              backgroundTitle: options.notificationTitle ?? DEFAULT_NOTIFICATION_TITLE,
              backgroundMessage: options.notificationText ?? DEFAULT_NOTIFICATION_TEXT,
            }
          : {}),
        requestPermissions: true,
        stale: false,
        distanceFilter: 0,
      },
      (location, error) => {
        if (stopped) return; // a late delivery after stop
        if (error) onError(toGeoError(error));
        else if (location) onPoint(toTrackPoint(location));
      },
    );
    return () => {
      if (stopped) return Promise.resolve();
      stopping ??= BackgroundGeolocation.removeWatcher({ id })
        .then(() => {
          stopped = true;
        })
        .finally(() => {
          stopping = undefined;
        });
      return stopping;
    };
  },
};
