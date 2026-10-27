// Platform contracts (Orchestrator-owned). Web and Android each implement
// these; features depend only on the interfaces.
import type { TrackPoint } from '@offlead/core';

export interface GeoWatchOptions {
  /** Ask for continued recording with the screen off (Android foreground service). */
  background: boolean;
  /** Notification text while recording on Android. */
  notificationTitle?: string;
  notificationText?: string;
}

export type GeoPermission = 'granted' | 'denied' | 'prompt';

export interface GeoProvider {
  permission(): Promise<GeoPermission>;
  requestPermission(): Promise<GeoPermission>;
  currentPosition(): Promise<TrackPoint>;
  /** Starts watching; returns a stop function. */
  watch(
    options: GeoWatchOptions,
    onPoint: (point: TrackPoint) => void,
    onError: (error: Error) => void,
  ): Promise<() => Promise<void>>;
}

export interface ShareImage {
  /** PNG bytes. */
  png: Blob;
  /** Transparent sticker PNG for Instagram Stories, if available. */
  sticker?: Blob;
  backgroundTopColor?: string;
  backgroundBottomColor?: string;
}

export interface ShareProvider {
  canShareToStories(): Promise<boolean>;
  shareToStories(image: ShareImage): Promise<void>;
  shareSheet(image: ShareImage, title: string): Promise<void>;
  saveImage(image: ShareImage, fileName: string): Promise<void>;
}
