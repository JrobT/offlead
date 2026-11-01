import type { Pt } from '../share/routeGeometry';
import { summaryStrings } from './summaryStrings';

const W = 320;
const H = 180;

/**
 * The walked route, drawn as a flat SVG (no map: the map costs seconds of CPU
 * and the summary has no tiles to wait for). The same fit as the share card.
 */
export function RoutePreview({ segments }: { segments: [number, number][][] }) {
  if (segments.length === 0) return null;
  // Fit all segments together so they keep their relative places.
  const all = segments.flat();
  const frame = frameOf(all);
  const framed = segments.map((seg) => seg.map((p) => frame(p)));
  const paths = framed.map(toPath);
  const start = framed[0]?.[0];
  return (
    <svg
      role="img"
      aria-label={summaryStrings.routeLabel}
      data-testid="route-preview"
      viewBox={`0 0 ${W} ${H}`}
      className="h-auto w-full rounded-lg border border-border-subtle bg-map-land"
    >
      {paths.map((d, i) => (
        <g key={i} fill="none" strokeLinecap="round" strokeLinejoin="round">
          <path d={d} className="stroke-route-casing" strokeWidth={9} />
          <path d={d} className="stroke-route" strokeWidth={5} />
        </g>
      ))}
      {/* The start: a primary dot on a casing, as on the loops map (DESIGN.md §1, map style). */}
      {start && (
        <circle
          cx={start[0]}
          cy={start[1]}
          r={7}
          className="fill-primary stroke-route-casing"
          strokeWidth={2.5}
        />
      )}
    </svg>
  );
}

function frameOf(points: [number, number][]): (p: [number, number]) => Pt {
  let minLng = Infinity;
  let maxLng = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;
  for (const [lng, lat] of points) {
    minLng = Math.min(minLng, lng);
    maxLng = Math.max(maxLng, lng);
    minLat = Math.min(minLat, lat);
    maxLat = Math.max(maxLat, lat);
  }
  const kx = Math.cos((((minLat + maxLat) / 2) * Math.PI) / 180);
  const bw = (maxLng - minLng) * kx;
  const bh = maxLat - minLat;
  const inset = 16;
  const scale = Math.min(
    bw > 0 ? (W - 2 * inset) / bw : Infinity,
    bh > 0 ? (H - 2 * inset) / bh : Infinity,
  );
  const s = Number.isFinite(scale) ? scale : 1;
  const ox = (W - bw * s) / 2;
  const oy = (H - bh * s) / 2;
  return ([lng, lat]) => [ox + (lng - minLng) * kx * s, oy + (maxLat - lat) * s];
}

function toPath(points: Pt[]): string {
  return points
    .map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`)
    .join(' ');
}
