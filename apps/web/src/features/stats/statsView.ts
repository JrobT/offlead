// Pure helpers for the Stats tab: labels, durations and the map's geometry.
import { DEFAULT_TIME_ZONE, type PeriodRange, type Walk } from '@offlead/core';
import { statsStrings as t } from './statsStrings';

/** "41 min", "1 h 5 min", "2 h". Never shows seconds. */
export function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.round(seconds / 60));
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h === 0) return `${m}\u00a0${t.minutes}`;
  if (m === 0) return `${h}\u00a0${t.hours}`;
  return `${h}\u00a0${t.hours} ${m}\u00a0${t.minutes}`;
}

const dayMonth = new Intl.DateTimeFormat('en-GB', {
  timeZone: DEFAULT_TIME_ZONE,
  day: 'numeric',
  month: 'short',
});
const monthYear = new Intl.DateTimeFormat('en-GB', {
  timeZone: DEFAULT_TIME_ZONE,
  month: 'long',
  year: 'numeric',
});

/** "26 Oct – 1 Nov", "October 2026" or "2026". */
export function periodLabel(range: PeriodRange): string {
  if (range.period === 'year') return range.key;
  if (range.period === 'month') return monthYear.format(range.start);
  return `${dayMonth.format(range.start)} – ${dayMonth.format(range.end - 1)}`;
}

/** Park ids are opaque; a readable id ("park-eagle-pond") gets a readable name. */
export function parkName(id: string): string {
  const m = /^park-([a-z][a-z-]*)$/.exec(id);
  if (!m) return t.unnamedPark;
  return m[1]!
    .split('-')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

// ---- All-walks map: a flat SVG, no tiles ---------------------------------

export const MAP_W = 320;
export const MAP_H = 200;
const MAX_POINTS = 150;

/** Keeps at most `MAX_POINTS` points, always the first and last. */
function thin<T>(points: readonly T[]): T[] {
  if (points.length <= MAX_POINTS) return [...points];
  const step = (points.length - 1) / (MAX_POINTS - 1);
  return Array.from({ length: MAX_POINTS }, (_, i) => points[Math.round(i * step)]!);
}

/** One SVG path per walk with a track, all fitted into one frame. Empty if no track. */
export function overviewPaths(walks: readonly Pick<Walk, 'track'>[]): string[] {
  const lines = walks
    .map((w) => thin(w.track.filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng))))
    .filter((l) => l.length >= 2);
  if (lines.length === 0) return [];
  let minLng = Infinity;
  let maxLng = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;
  for (const l of lines)
    for (const p of l) {
      minLng = Math.min(minLng, p.lng);
      maxLng = Math.max(maxLng, p.lng);
      minLat = Math.min(minLat, p.lat);
      maxLat = Math.max(maxLat, p.lat);
    }
  const kx = Math.cos((((minLat + maxLat) / 2) * Math.PI) / 180);
  const bw = (maxLng - minLng) * kx;
  const bh = maxLat - minLat;
  const inset = 16;
  const scale = Math.min(
    bw > 0 ? (MAP_W - 2 * inset) / bw : Infinity,
    bh > 0 ? (MAP_H - 2 * inset) / bh : Infinity,
  );
  const s = Number.isFinite(scale) ? scale : 1;
  const ox = (MAP_W - bw * s) / 2;
  const oy = (MAP_H - bh * s) / 2;
  return lines.map((l) =>
    l
      .map(
        (p, i) =>
          `${i === 0 ? 'M' : 'L'}${(ox + (p.lng - minLng) * kx * s).toFixed(1)} ${(oy + (maxLat - p.lat) * s).toFixed(1)}`,
      )
      .join(' '),
  );
}
