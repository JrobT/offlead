// Domain records stored on the device (SPEC §11). Schema v1, designed to
// upload unchanged when accounts arrive in release 2.
import type { Goal } from './goal';
import type { LatLng } from './geo';

export const SCHEMA_VERSION = 1;

export interface TrackPoint {
  lat: number;
  lng: number;
  /** Epoch milliseconds. */
  t: number;
  /** Horizontal accuracy in metres. */
  accuracy: number;
}

export interface Walk {
  id: string; // UUIDv7
  startedAt: number;
  endedAt: number;
  durationSec: number;
  movingSec: number;
  distanceM: number;
  stepsEst: number;
  goal: Goal;
  track: TrackPoint[];
  greenShare: number; // 0..1
  parksPassed: string[];
  newParks: string[];
  loopId?: string;
  photoRef?: string;
  /** Paused stretches (epoch ms), so the summary can be recomputed from the saved track. */
  pauses?: { from: number; to: number }[];
  /** Steps counted by a sensor, when available (stride calibration); `stepsEst` comes from pace. */
  stepsCounted?: number;
  schemaVersion: number;
  syncState: 'local' | 'uploaded';
  /**
   * True while the walk is being recorded (a draft: `endedAt` is 0 and the
   * summary fields are not filled yet). `finishWalk` removes it. Lists of
   * past walks must skip drafts.
   */
  recording?: boolean;
  /** Where the walk began, kept on a draft so a resume aims at the same point. Dropped on finish. */
  startPoint?: LatLng;
}

export interface OffLeadScore {
  score: number; // 0..1, higher = more likely off-lead OK
  confidence: number; // 0..1
  source: 'estimate' | 'reports';
}

export type PinType = 'water' | 'dog_bin' | 'dog_park' | 'dog_pub' | 'bin';

export interface Pin {
  id: string;
  type: PinType;
  lat: number;
  lng: number;
  name?: string;
}

export interface Loop {
  id: string; // hash of geometry
  geometry: string; // encoded polyline
  distanceM: number;
  estDurationSec: number;
  greenShare: number;
  offLead: OffLeadScore;
  pins: Pin[];
  parksPassed: string[];
  /**
   * Named places the loop passes that `autoName` doesn't say (water first, at most 2), for the
   * "ready" line. Missing on loops saved before it existed, and when the map names nothing more.
   */
  alsoPasses?: string[];
  autoName: string;
  seed: number;
  start: LatLng;
  createdAt: number;
}

export interface Favourite {
  loopId: string;
  savedAt: number;
}

export interface ParkSeen {
  parkId: string;
  firstSeenAt: number;
  visits: number;
}

export interface Settings {
  key: 'app';
  metresPerMinute: number;
  metresPerStep: number;
  units: 'km' | 'mi';
  theme: 'system' | 'light' | 'dark';
  lastGoal?: Goal;
  /** 'auto' calibrates pace from recent walks (T21); 'manual' keeps the user's value. */
  paceMode?: 'auto' | 'manual';
  /**
   * "Share anonymous usage counts" (privacy audit PRIV-06). Missing means on, the default;
   * false means the app never queues or sends a counter. Not an indexed field.
   */
  shareUsageCounts?: boolean;
  installId: string;
}
