// Types only, so screens can import them without pulling the renderer into
// the shell bundle.
import type { Line } from '@offlead/core';

export const CARD_LAYOUTS = ['route', 'stats', 'teemo'] as const;
/** route-hero, stats-hero and Teemo-hero (DESIGN.md section 8). */
export type CardLayout = (typeof CARD_LAYOUTS)[number];

export const CARD_STYLES = ['graphic', 'photo'] as const;
export type CardStyle = (typeof CARD_STYLES)[number];

export type Units = 'km' | 'mi';

/**
 * Everything a share card shows. Deliberately plain: a few walk stats and the
 * route as a Line. No start coordinates are ever drawn, and nothing here is a
 * place name.
 */
export interface ShareCardData {
  /** Epoch milliseconds; only the date is drawn. */
  startedAt: number;
  durationSec: number;
  distanceM: number;
  stepsEst: number;
  /** 0..1 */
  greenShare: number;
  /** The route, [lng, lat] pairs. Drawn as an abstract line fitted to its own box. */
  line: Line;
}
