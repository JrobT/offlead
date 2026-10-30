import { Drop } from '@phosphor-icons/react/dist/csr/Drop';
import { Trash } from '@phosphor-icons/react/dist/csr/Trash';
import type { CSSProperties, ReactNode } from 'react';
import { cx } from '../../ui/cx';
import { STAGGER_ROWS, staggerMs } from '../../ui/motion/tokens';
import './homeMap.css';

export type HomeMapVariant = 'loop' | 'square' | 'start';

// The drawing's own units. The box crops it to fit (`slice`), so everything that matters sits
// in the middle: x 60-300 and y 60-240 stay in view from a wide, short box to a tall one.
const W = 360;
const H = 300;

const LOOP =
  'M150 204 C132 170 132 120 168 96 C200 74 262 72 290 96 C316 118 310 170 280 192 ' +
  'C252 212 196 222 150 204 Z';
const START = { x: 150, y: 204 };
const CENTRE = { x: 232, y: 162 };
/** The picked-out grid square (the one the walker is in). */
const SQUARE = { x: 180, y: 120, size: 60 };

const ROADS = [
  'M-10 262 C80 250 160 246 230 254 S330 270 370 262',
  'M96 -10 C104 60 92 140 100 200 S108 280 104 310',
  'M230 -10 C236 30 262 50 370 46',
];

/** How long the loop takes to draw (DESIGN.md §5 `dur-route` for a 3 km loop). */
const HOME_ROUTE_MS = 1600;

/**
 * A dog pin as the map draws one (DESIGN.md §7): a bg circle, a border-strong ring, a glyph. On
 * the loop, it pops in once the loop has drawn, 40 ms after the pin before it (M6).
 */
function Pin({
  x,
  y,
  index,
  children,
}: {
  x: number;
  y: number;
  index: number;
  children: ReactNode;
}) {
  const delay = HOME_ROUTE_MS + staggerMs(index, STAGGER_ROWS);
  return (
    <g
      className="ol-home-pin"
      data-testid="home-map-pin"
      style={{ '--ol-pin-delay': `${delay}ms` } as CSSProperties}
    >
      <circle
        cx={x}
        cy={y}
        r={13}
        fill="var(--ol-bg)"
        stroke="var(--ol-border-strong)"
        strokeWidth={1.5}
      />
      <g transform={`translate(${x - 8} ${y - 8})`} className="text-text">
        {children}
      </g>
    </g>
  );
}

/** The position dot (DESIGN.md §1, "While walking"): `route` with a `route-casing` ring. */
function PositionDot({ x, y }: { x: number; y: number }) {
  return (
    <>
      <circle
        cx={x}
        cy={y}
        r={17}
        fill="none"
        stroke="var(--ol-route)"
        strokeOpacity={0.6}
        strokeWidth={2}
      />
      <circle
        cx={x}
        cy={y}
        r={7}
        fill="var(--ol-route)"
        stroke="var(--ol-route-casing)"
        strokeWidth={2.5}
      />
    </>
  );
}

/**
 * The illustrated map on Walk and in the first-run intro (DESIGN.md §7, T34). A drawing in the
 * map style's colours, not a real map: nothing is known about where the walker is yet, and no
 * tiles are fetched. Decorative; the words beside it say everything. It fills its box (the
 * parent sizes it) and crops rather than stretches. The loop draws itself once and its pins
 * then pop in (M6); under reduced motion they are simply there.
 */
export function HomeMap({
  variant = 'loop',
  className,
  children,
}: {
  variant?: HomeMapVariant;
  className?: string;
  /** Laid over the drawing (Teemo). */
  children?: ReactNode;
}) {
  // The loop draws itself, then its pins pop in (homeMap.css); under reduced motion both are there.
  const draw = 'ol-home-route';
  return (
    <div
      data-testid="home-map"
      data-variant={variant}
      className={cx('relative overflow-hidden rounded-lg bg-map-land', className)}
    >
      <svg
        aria-hidden="true"
        focusable="false"
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="xMidYMid slice"
        className="absolute inset-0 size-full"
      >
        <path d="M0 0 H130 C120 40 90 70 40 80 C20 84 0 90 0 90 Z" fill="var(--ol-map-wood)" />
        <path d="M360 300 H250 C262 270 300 250 360 244 Z" fill="var(--ol-map-wood)" />
        <path
          d="M120 120 C112 82 150 60 205 62 C262 64 312 80 318 128 C324 176 300 214 250 224 C200 234 140 222 126 186 C120 168 124 140 120 120 Z"
          fill="var(--ol-map-park)"
        />
        <path
          d="M150 150 C150 132 170 124 186 132 C200 140 196 160 180 166 C164 170 150 164 150 150 Z"
          fill="var(--ol-map-wood)"
        />
        <path
          d="M258 108 C258 94 274 88 288 92 C302 96 304 112 294 120 C282 128 260 124 258 108 Z"
          fill="var(--ol-map-water)"
        />
        <g fill="none" strokeLinecap="round">
          {ROADS.map((d) => (
            <path key={d} d={d} stroke="var(--ol-map-road-casing)" strokeWidth={14} />
          ))}
          {ROADS.map((d) => (
            <path key={d} d={d} stroke="var(--ol-map-road)" strokeWidth={10} />
          ))}
        </g>

        {variant === 'square' && (
          <g fill="none">
            {[60, 120, 180, 240, 300].map((x) => (
              <path
                key={`x${x}`}
                d={`M${x} 0 V${H}`}
                stroke="var(--ol-map-label)"
                strokeOpacity={0.18}
                strokeWidth={1}
              />
            ))}
            {[0, 60, 120, 180, 240].map((y) => (
              <path
                key={`y${y}`}
                d={`M0 ${y} H${W}`}
                stroke="var(--ol-map-label)"
                strokeOpacity={0.18}
                strokeWidth={1}
              />
            ))}
            <rect
              x={SQUARE.x}
              y={SQUARE.y}
              width={SQUARE.size}
              height={SQUARE.size}
              rx={4}
              stroke="var(--ol-accent)"
              strokeWidth={3}
            />
          </g>
        )}

        {variant === 'loop' && (
          <g fill="none" strokeLinecap="round" strokeLinejoin="round">
            <path
              d={LOOP}
              pathLength={1}
              stroke="var(--ol-route-casing)"
              strokeWidth={9}
              className={draw}
            />
            <path
              d={LOOP}
              pathLength={1}
              stroke="var(--ol-route)"
              strokeWidth={5}
              className={draw}
            />
          </g>
        )}
        {variant === 'loop' && (
          <>
            <Pin x={292} y={130} index={0}>
              <Drop size={16} />
            </Pin>
            <Pin x={214} y={214} index={1}>
              <Trash size={16} />
            </Pin>
            <circle
              cx={START.x}
              cy={START.y}
              r={6}
              fill="var(--ol-primary)"
              stroke="var(--ol-route-casing)"
              strokeWidth={2.5}
            />
          </>
        )}
        {variant === 'square' && (
          <PositionDot x={SQUARE.x + SQUARE.size * 0.6} y={SQUARE.y + SQUARE.size * 0.4} />
        )}
        {variant === 'start' && <PositionDot x={CENTRE.x} y={CENTRE.y} />}
      </svg>
      {children}
    </div>
  );
}
