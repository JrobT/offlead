// Bridge to the app's own Android plugin
// (android/app/src/main/java/app/offlead/OffleadNativePlugin.java).
// Native only: on the web every call rejects as unimplemented.
import { registerPlugin, type PermissionState } from '@capacitor/core';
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

export interface OffleadNativePlugin {
  notificationPermission(): Promise<NotificationPermissionState>;
  requestNotificationPermission(): Promise<NotificationPermissionState>;
  powerStatus(): Promise<PowerStatus>;
  /**
   * Walk journal: a native write-ahead log of track points (`files/journal/<walkId>.jsonl`).
   * It keeps working after the WebView pauses IndexedDB with the screen off.
   */
  journalAppend(options: {
    walkId: string;
    points: TrackPoint[];
  }): Promise<{ appended: number; bytes: number }>;
  journalRead(options: { walkId: string }): Promise<{ points: TrackPoint[] }>;
  journalClear(options: { walkId: string }): Promise<{ deleted: boolean }>;
  /** Whether the phone's Location switch is on (separate from this app's permission). */
  locationEnabled(): Promise<{ enabled: boolean }>;
  /** Opens the phone's Location settings screen (where the user switches Location on). */
  openLocationSettings(): Promise<void>;
  /** Writes to the app's external files dir (`.../files/exports/<name>`) and returns the absolute path. */
  writeTextFile(options: { name: string; data: string }): Promise<{ path: string }>;
}

export const OffleadNative = registerPlugin<OffleadNativePlugin>('OffleadNative');
