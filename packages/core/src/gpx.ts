// GPX 1.1 export of walks (decision 55): the backup of data that lives only on
// the phone. Pure and DOM-free; callers pass plain walk data, so this module
// never reads a database. One <trk> per walk; a paused stretch splits the walk
// into separate <trkseg> elements, so a viewer doesn't draw a line across the
// pause. Opens in Strava, Komoot, Garmin Connect, OsmAnd and the like.
//
// A walker's own places go in as <wpt> elements before the tracks (GPX 1.1 order).
//
// GPX 1.1 has no <time> on <trk> (only on <metadata>, <wpt> and <trkpt>), so a
// walk's start time is the first point's <time> and is also named in <desc>.

/** A point of a walk's track. `TrackPoint` fits; `ele` (metres) is written when present. */
export interface GpxPoint {
  lat: number;
  lng: number;
  /** Epoch milliseconds. */
  t: number;
  /** Elevation in metres, when a fix carried one. */
  ele?: number;
}

/** The part of a `Walk` the export needs (a `Walk` fits as it is). */
export interface GpxWalk {
  /** The walk's name, for example the loop's name or "Free walk". */
  name: string;
  /** Epoch milliseconds. */
  startedAt: number;
  track?: readonly GpxPoint[];
  /** Paused stretches (epoch ms). A closed pause (`to > from`) breaks the track into segments. */
  pauses?: readonly { from: number; to: number }[];
}

/** A named point written as a `<wpt>` (a walker's own place). Bad positions are left out. */
export interface GpxWaypoint {
  name: string;
  lat: number;
  lng: number;
  /** When the point was made (epoch ms); written as `<time>` when valid. */
  t?: number;
}

export interface GpxOptions {
  /** When the file was made (epoch ms); written as the file's `<metadata><time>`. Default: now. */
  exportedAt?: number;
  /** Points to write before the tracks, in the order given (GPX 1.1 puts `<wpt>` before `<trk>`). */
  waypoints?: readonly GpxWaypoint[];
}

export const GPX_MIME_TYPE = 'application/gpx+xml';

const GPX_HEADER =
  '<?xml version="1.0" encoding="UTF-8"?>\n' +
  '<gpx version="1.1" creator="Offlead" xmlns="http://www.topografix.com/GPX/1/1" ' +
  'xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" ' +
  'xsi:schemaLocation="http://www.topografix.com/GPX/1/1 http://www.topografix.com/GPX/1/1/gpx.xsd">\n';

// Characters XML 1.0 can't carry at all (control characters other than tab, newline and
// carriage return, and the two non-characters). They are dropped, never escaped.
// eslint-disable-next-line no-control-regex
const XML_INVALID = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g;

/** Escapes text for an XML element or attribute: `& < > " '`, and drops characters XML can't hold. */
export function escapeXml(text: string): string {
  return text
    .replace(XML_INVALID, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** ISO 8601 in UTC (`2026-10-29T08:15:00Z`); fractional seconds only when there are some. Undefined for a bad time. */
export function gpxTime(ms: number): string | undefined {
  if (!Number.isFinite(ms)) return undefined;
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return undefined;
  return date.toISOString().replace('.000Z', 'Z');
}

/** A decimal with at most `places` places and no exponent, as `xsd:decimal` needs. */
function decimal(value: number, places: number): string {
  const fixed = value.toFixed(places);
  const trimmed = fixed.includes('.') ? fixed.replace(/0+$/, '').replace(/\.$/, '') : fixed;
  return trimmed === '-0' ? '0' : trimmed;
}

function validPoint(p: GpxPoint): boolean {
  return (
    Number.isFinite(p.lat) &&
    Number.isFinite(p.lng) &&
    Math.abs(p.lat) <= 90 &&
    Math.abs(p.lng) <= 180 &&
    gpxTime(p.t) !== undefined
  );
}

/**
 * The track as segments: points that fall inside a pause are dropped (the recorder doesn't keep
 * them either), and a pause between two points starts a new segment. Bad points are skipped.
 * Empty segments are left out.
 */
export function gpxSegments(walk: Pick<GpxWalk, 'track' | 'pauses'>): GpxPoint[][] {
  const pauses = (walk.pauses ?? []).filter((p) => p.to > p.from);
  const points = (walk.track ?? []).filter(validPoint);
  const segments: GpxPoint[][] = [];
  let current: GpxPoint[] = [];
  let previous: GpxPoint | undefined;
  for (const point of points) {
    if (pauses.some((p) => point.t >= p.from && point.t < p.to)) continue;
    // A pause that lies between the previous kept point and this one ends the segment.
    const broken =
      previous !== undefined && pauses.some((p) => p.from < point.t && p.to > previous!.t);
    if (broken && current.length > 0) {
      segments.push(current);
      current = [];
    }
    current.push(point);
    previous = point;
  }
  if (current.length > 0) segments.push(current);
  return segments;
}

function trkpt(p: GpxPoint): string {
  const ele =
    typeof p.ele === 'number' && Number.isFinite(p.ele) ? `<ele>${decimal(p.ele, 2)}</ele>` : '';
  return `<trkpt lat="${decimal(p.lat, 7)}" lon="${decimal(p.lng, 7)}">${ele}<time>${gpxTime(p.t)}</time></trkpt>`;
}

function track(walk: GpxWalk): string {
  const started = gpxTime(walk.startedAt);
  const lines = ['  <trk>', `    <name>${escapeXml(walk.name)}</name>`];
  if (started) lines.push(`    <desc>${escapeXml(`Walk started ${started}`)}</desc>`);
  for (const segment of gpxSegments(walk)) {
    lines.push('    <trkseg>');
    for (const p of segment) lines.push(`      ${trkpt(p)}`);
    lines.push('    </trkseg>');
  }
  lines.push('  </trk>');
  return lines.join('\n');
}

function waypoint(w: GpxWaypoint): string | undefined {
  if (!validPoint({ lat: w.lat, lng: w.lng, t: 0 })) return undefined;
  const time = w.t !== undefined ? gpxTime(w.t) : undefined;
  // GPX 1.1 orders a `<wpt>`'s children: time before name.
  return (
    `  <wpt lat="${decimal(w.lat, 7)}" lon="${decimal(w.lng, 7)}">` +
    `${time ? `<time>${time}</time>` : ''}<name>${escapeXml(w.name)}</name></wpt>`
  );
}

/**
 * A GPX 1.1 document with one `<trk>` per walk, in the order given, after one `<wpt>` for each
 * of `options.waypoints`.
 */
export function walksToGpx(walks: readonly GpxWalk[], options: GpxOptions = {}): string {
  const made = gpxTime(options.exportedAt ?? Date.now());
  const metadata = made ? `  <metadata><time>${made}</time></metadata>\n` : '';
  const points = (options.waypoints ?? []).flatMap((w) => waypoint(w) ?? []);
  const waypoints = points.map((line) => `${line}\n`).join('');
  return `${GPX_HEADER}${metadata}${waypoints}${walks.map(track).join('\n')}${walks.length > 0 ? '\n' : ''}</gpx>\n`;
}

/** A GPX 1.1 document of one walk. */
export function walkToGpx(walk: GpxWalk, options: GpxOptions = {}): string {
  return walksToGpx([walk], options);
}

/**
 * `offlead-walk-2026-10-29.gpx` for one walk, `offlead-walks-2026-10-29.gpx` for all of them.
 * `stamp` is the date as YYYY-MM-DD in the walker's local time (the caller knows the time zone).
 */
export function gpxFileName(kind: 'walk' | 'walks', stamp: string): string {
  return `offlead-${kind}-${stamp}.gpx`;
}
