// Bridge to the app's walk recorder
// (android/app/src/main/java/app/offlead/WalkRecorderPlugin.java and
// WalkRecorderService.java): a foreground location service that appends every
// fix to the walk's native journal as it arrives (decision 43).
// Native only: on the web every call rejects as unimplemented.
import { registerPlugin, type PermissionState } from '@capacitor/core';
import type { TrackPoint } from '@offlead/core';

/** A fix as the recorder delivers it live: a TrackPoint plus its number in the session. */
export interface RecorderFix extends TrackPoint {
  /** 1 for the session's first fix, then +1 per fix. A jump means the page missed some. */
  n: number;
}

export interface RecorderStatus {
  recording: boolean;
  /** True when `start` re-attached to this walk's running recording (a relaunched page). */
  resumed: boolean;
  walkId?: string;
  background: boolean;
  /** When the recording (or, after a kill, the walk's journal) started; 0 when idle. */
  startedAt: number;
  fixes: number;
  /** The notification's distance estimate; the page's own filter is the real figure. */
  distanceM: number;
  /** Fixes appended to the journal this session. */
  journaled: number;
  /** True if a journal write failed; recording carries on without the journal. */
  journalFailed: boolean;
}

export interface RecorderStartOptions {
  /** Journals every fix to `files/journal/<walkId>.jsonl`. */
  walkId?: string;
  /** The foreground service and its notification (screen-off recording). Default true. */
  background?: boolean;
  /**
   * Notification title and text. `{time}`, `{distance}` (km) and
   * `{distance_mi}` are filled in natively and kept current with the screen off.
   */
  title?: string;
  text?: string;
  /** When the walk began (epoch ms); the notification's time runs from here. */
  startedAt?: number;
}

/** Error codes the recorder rejects with. */
export type RecorderErrorCode = 'NOT_AUTHORIZED' | 'LOCATION_OFF' | 'TIMEOUT' | 'START_FAILED';

export interface WalkRecorderPlugin {
  checkPermissions(): Promise<{ location: PermissionState }>;
  requestPermissions(options?: {
    permissions: 'location'[];
  }): Promise<{ location: PermissionState }>;
  /** Starts recording, or re-attaches when this walk is already recording. */
  start(options: RecorderStartOptions): Promise<RecorderStatus>;
  stop(): Promise<RecorderStatus>;
  status(): Promise<RecorderStatus>;
  /**
   * New notification templates (`{time}`, `{distance}`, `{distance_mi}`, kept
   * current natively); a no-op when not recording. `pausedMs` is the time
   * spent paused so far, which `{time}` leaves out. `paused` stops the distance count and eases GPS to
   * balanced power until it is false again.
   */
  updateNotification(options: {
    title: string;
    text: string;
    pausedMs?: number;
    paused?: boolean;
  }): Promise<void>;
  /** One fresh fix (at most 10 s old). */
  currentPosition(options: { timeoutMs: number }): Promise<TrackPoint>;
}

/** Window events the recorder sends with evaluateJavascript (they reach a frozen page too). */
export const FIX_EVENT = 'offleadwalkfix';
export const AVAILABILITY_EVENT = 'offleadwalkavailability';

export interface FixEvent extends Event {
  /**
   * Consecutive fixes, oldest first: one with the screen on; with the screen off the
   * recorder holds them and sends them together at most every 10 s (review S13).
   */
  fixes?: RecorderFix[];
  /** A single fix (older builds). */
  fix?: RecorderFix;
}

export interface AvailabilityEvent extends Event {
  available?: boolean;
  locationEnabled?: boolean;
}

export const WalkRecorder = registerPlugin<WalkRecorderPlugin>('WalkRecorder');
