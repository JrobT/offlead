// Platform contracts (Orchestrator-owned). Web and Android each implement
// these; features depend only on the interfaces.
import type { TrackPoint } from '@offlead/core';

export interface GeoWatchOptions {
  /** Ask for continued recording with the screen off (Android foreground service). */
  background: boolean;
  /** Notification text while recording on Android. */
  notificationTitle?: string;
  notificationText?: string;
  /** When the walk began (epoch ms), so the notification's clock starts there (N6). */
  startedAt?: number;
  /**
   * The walk's id. On Android the location service appends every fix to the
   * native journal for this walk (decision 43), so recording survives a
   * frozen or killed WebView. Ignored on the web.
   */
  walkId?: string;
}

/**
 * The native write-ahead journal of a walk's fixes (Android only). The page
 * folds a journal into the walk's Dexie draft, then clears it once that
 * Dexie write has committed.
 */
export interface WalkJournal {
  /** Walk ids that have a journal on disk. */
  list(): Promise<string[]>;
  /** The walk's points; with `afterT`, only those after it (what the page doesn't have yet). */
  read(walkId: string, afterT?: number): Promise<TrackPoint[]>;
  clear(walkId: string): Promise<void>;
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
  /** The native journal; undefined on the web, where Dexie is the only store. */
  journal?: WalkJournal;
  /**
   * Updates the recording notification (Android); a no-op elsewhere. The text
   * may hold `{time}`, `{distance}` and `{distance_mi}`, which the service keeps
   * current with the screen off; `pausedMs` (time paused so far) is left out of `{time}`.
   * `paused` lets the service stop counting distance and ease GPS to balanced power (N1, N6).
   */
  updateNotification?(
    title: string,
    text: string,
    pausedMs?: number,
    paused?: boolean,
  ): Promise<void>;
  /**
   * What the native recorder is doing (Android): it outlives the page, so a walk
   * can still be recording when the app is relaunched. The web has no such
   * recorder: never recording.
   */
  recordingStatus?(): Promise<{ recording: boolean; walkId?: string }>;
  /** Whether the phone's Location switch is on (Android); browsers can't tell, so true. */
  locationEnabled?(): Promise<boolean>;
}

export interface ShareImage {
  /** The full 1080 x 1920 story-sized card, PNG bytes. */
  png: Blob;
  /** The file name when the PNG is shared as a file or downloaded. */
  fileName?: string;
}

/** Any other file the app hands to the user (the GPX export, decision 55). */
export interface ShareFile {
  blob: Blob;
  /** Plain `[A-Za-z0-9._-]` name, with its extension. */
  fileName: string;
}

export interface ShareProvider {
  /** Opens the system share sheet with the card (a download where the browser has none). */
  shareSheet(image: ShareImage, title: string): Promise<void>;
  saveImage(image: ShareImage, fileName: string): Promise<void>;
  /** Opens the system share sheet with the file (Android); a download in the browser. */
  shareFile(file: ShareFile, title: string): Promise<void>;
}
