// Bridge to the app's own Android plugin
// (android/app/src/main/java/app/offlead/OffleadNativePlugin.java).
// Native only: on the web every call rejects as unimplemented.
import { registerPlugin, type PermissionState, type PluginListenerHandle } from '@capacitor/core';
import type { TrackPoint } from '@offlead/core';

export interface NotificationPermissionState {
  notifications: PermissionState;
  /** False if the user has turned the app's notifications off in Settings. */
  enabled: boolean;
}

export interface PowerStatus {
  /** True when the app is exempt from battery optimisation ("Unrestricted"). */
  ignoringBatteryOptimizations: boolean;
  powerSaveMode: boolean;
  deviceIdleMode: boolean;
}

export interface DeviceInfo {
  manufacturer: string;
  sdkInt: number;
}

export interface NetworkStatus {
  /** True when the default network reaches the internet and Android has validated it. */
  online: boolean;
  /** Android's NET_CAPABILITY_VALIDATED: false on a captive Wi-Fi that has not let the phone through. */
  validated: boolean;
}

export interface OffleadNativePlugin {
  /** Whether the phone has a working connection (`navigator.onLine` is always true in the app WebView). */
  networkStatus(): Promise<NetworkStatus>;
  /** Fires when `online` or `validated` changes. */
  addListener(
    eventName: 'networkChange',
    listener: (status: NetworkStatus) => void,
  ): Promise<PluginListenerHandle>;
  notificationPermission(): Promise<NotificationPermissionState>;
  requestNotificationPermission(): Promise<NotificationPermissionState>;
  powerStatus(): Promise<PowerStatus>;
  /** The phone's maker (lower case, e.g. `samsung`) and Android SDK level. */
  deviceInfo(): Promise<DeviceInfo>;
  /**
   * Opens Battery saver settings, or this app's info page (where Battery →
   * Unrestricted keeps a Samsung from putting the app to sleep).
   */
  openPowerSettings(options: { target: 'batterySaver' | 'app' }): Promise<void>;
  /** Walk ids that have a native journal on disk. */
  journalList(): Promise<{ walkIds: string[] }>;
  /**
   * Walk journal: a native write-ahead log of track points (`files/journal/<walkId>.jsonl`).
   * It keeps working after the WebView pauses IndexedDB with the screen off. Since T14 the
   * recorder appends every fix itself (geo.watch with a walkId); journalAppend is the T5
   * spike's page-side path.
   */
  journalAppend(options: {
    walkId: string;
    points: TrackPoint[];
  }): Promise<{ appended: number; bytes: number }>;
  /** The journal's points; with `afterT`, only those with `t > afterT` (review S12). */
  journalRead(options: { walkId: string; afterT?: number }): Promise<{ points: TrackPoint[] }>;
  journalClear(options: { walkId: string }): Promise<{ deleted: boolean }>;
  /** Whether the phone's Location switch is on (separate from this app's permission). */
  locationEnabled(): Promise<{ enabled: boolean }>;
  /** Opens the phone's Location settings screen (where the user switches Location on). */
  openLocationSettings(): Promise<void>;
  /** Writes to the app's external files dir (`.../files/exports/<name>`) and returns the absolute path. */
  writeTextFile(options: { name: string; data: string }): Promise<{ path: string }>;
  /**
   * "Delete all data", the native half (privacy audit PRIV-04): clears the WebView's HTTP
   * cache (memory and disk) and deletes every file under `files/exports` (and the external
   * `exports` dir debug builds use) and `cache/share` (the last shared card). Rejects if
   * anything could not be deleted.
   */
  clearWebData(): Promise<{ cacheCleared: boolean; exportsDeleted: number }>;
  requestReview(): Promise<void>;
}

export const OffleadNative = registerPlugin<OffleadNativePlugin>('OffleadNative');
