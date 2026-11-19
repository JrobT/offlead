// Building blocks for the promo: fonts, the headline reveal, chips, the phone, the map and Teemo.
// Everything uses the tokens in theme.ts; screens and Teemo are the real files (scripts/assets.mjs).
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import {
  continueRender,
  delayRender,
  Easing,
  Img,
  interpolate,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import { C, EASE_IN_OUT, EXPO_OUT, FONT_BODY, FONT_DISPLAY, SPRING, WORD_STAGGER } from './theme';

const expoOut = Easing.bezier(...EXPO_OUT);
const easeInOut = Easing.bezier(...EASE_IN_OUT);

/** A spring from `start` (frames), 0 before it. */
export function useSpring(start: number, config: (typeof SPRING)[keyof typeof SPRING]): number {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  return spring({ frame: frame - start, fps, config });
}

/** 0 → 1 over `[start, start + length]` on a curve, clamped. */
export function useTween(
  start: number,
  length: number,
  curve: 'expo' | 'inOut' | 'linear' = 'expo',
) {
  const frame = useCurrentFrame();
  const easing = curve === 'expo' ? expoOut : curve === 'inOut' ? easeInOut : (t: number) => t;
  return interpolate(frame, [start, start + length], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing,
  });
}

// ---- Fonts ---------------------------------------------------------------------------------

/** Self-hosted Nunito and Figtree (the site's own WOFF2 files); the render waits for them. */
export function Fonts() {
  const [handle] = useState(() => delayRender('fonts'));
  useEffect(() => {
    const faces = [
      new FontFace('Nunito', `url(${staticFile('fonts/nunito-latin-wght-normal.woff2')})`, {
        weight: '200 1000',
      }),
      new FontFace('Figtree', `url(${staticFile('fonts/figtree-latin-wght-normal.woff2')})`, {
        weight: '300 900',
      }),
    ];
    Promise.all(faces.map((f) => f.load()))
      .then((loaded) => {
        for (const f of loaded) document.fonts.add(f);
        continueRender(handle);
      })
      .catch(() => continueRender(handle));
  }, [handle]);
  return null;
}

// ---- Type ----------------------------------------------------------------------------------

/**
 * A headline that reveals word by word, each word sliding up out of a mask (the site's motion,
 * DESIGN.md §10: expo out, 32 ms apart, no bounce). Exits by fading quickly from `exitAt`.
 */
export function Words({
  text,
  start,
  size,
  weight = 900,
  color = C.text,
  family = FONT_DISPLAY,
  align = 'center',
  lineHeight = 1.06,
  exitAt,
  style,
}: {
  text: string;
  start: number;
  size: number;
  weight?: number;
  color?: string;
  family?: string;
  align?: CSSProperties['textAlign'];
  lineHeight?: number;
  exitAt?: number;
  style?: CSSProperties;
}) {
  const frame = useCurrentFrame();
  const words = text.split(' ');
  const exit =
    exitAt === undefined
      ? 1
      : interpolate(frame, [exitAt, exitAt + 12], [1, 0], {
          extrapolateLeft: 'clamp',
          extrapolateRight: 'clamp',
        });
  return (
    <div
      style={{
        fontFamily: family,
        fontWeight: weight,
        fontSize: size,
        lineHeight,
        color,
        textAlign: align,
        letterSpacing: weight >= 800 ? '-0.015em' : 0,
        opacity: exit,
        ...style,
      }}
    >
      {words.map((w, i) => {
        const t = interpolate(
          frame,
          [start + i * WORD_STAGGER, start + i * WORD_STAGGER + 54],
          [0, 1],
          {
            extrapolateLeft: 'clamp',
            extrapolateRight: 'clamp',
            easing: expoOut,
          },
        );
        return (
          <span
            key={`${w}-${i}`}
            style={{
              display: 'inline-block',
              overflow: 'hidden',
              verticalAlign: 'top',
              paddingBottom: '0.08em',
              marginBottom: '-0.08em',
            }}
          >
            <span style={{ display: 'inline-block', transform: `translateY(${(1 - t) * 110}%)` }}>
              {w}
              {i < words.length - 1 ? ' ' : ''}
            </span>
          </span>
        );
      })}
    </div>
  );
}

/** A caption block: headline plus an optional smaller line, top of the frame. */
export function Caption({
  title,
  line,
  start,
  exitAt,
  top = 150,
}: {
  title: string;
  line?: string;
  start: number;
  exitAt?: number;
  top?: number;
}) {
  return (
    <div style={{ position: 'absolute', top, left: 72, right: 72 }}>
      <Words text={title} start={start} size={86} exitAt={exitAt} />
      {line ? (
        <Words
          text={line}
          start={start + 10}
          size={42}
          weight={500}
          family={FONT_BODY}
          color={C.textMuted}
          lineHeight={1.3}
          exitAt={exitAt}
          style={{ marginTop: 24 }}
        />
      ) : null}
    </div>
  );
}

// ---- Chips and buttons ----------------------------------------------------------------------

/** A pill like the app's chips; `selected` is mint on its 4 px lip (DESIGN.md §6). */
export function Chip({
  children,
  start,
  selected = false,
  size = 44,
  color,
  style,
}: {
  children: ReactNode;
  start: number;
  selected?: boolean;
  size?: number;
  color?: string;
  style?: CSSProperties;
}) {
  const s = useSpring(start, SPRING.pop);
  return (
    <div
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 14,
        padding: `${size * 0.42}px ${size * 0.75}px`,
        borderRadius: 999,
        fontFamily: FONT_BODY,
        fontWeight: 600,
        fontSize: size,
        lineHeight: 1,
        whiteSpace: 'nowrap',
        background: selected ? C.primary : C.surface,
        color: color ?? (selected ? C.onPrimary : C.text),
        boxShadow: selected ? `0 6px 0 ${C.primaryLip}` : `inset 0 0 0 2px ${C.borderSubtle}`,
        transform: `scale(${s}) translateY(${(1 - s) * 8}px)`,
        opacity: Math.min(1, s * 1.5),
        ...style,
      }}
    >
      {children}
    </div>
  );
}

/** A soft touch ripple (mint), for a tap at `at`. */
export function Ripple({ at, x, y }: { at: number; x: number; y: number }) {
  const frame = useCurrentFrame();
  const t = interpolate(frame, [at, at + 28], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: expoOut,
  });
  if (frame < at || frame > at + 30) return null;
  return (
    <div
      style={{
        position: 'absolute',
        left: x - 90,
        top: y - 90,
        width: 180,
        height: 180,
        borderRadius: '50%',
        border: `6px solid ${C.primary}`,
        transform: `scale(${0.3 + t * 0.9})`,
        opacity: 1 - t,
      }}
    />
  );
}

// ---- The phone ------------------------------------------------------------------------------

export const PHONE_W = 640;
export const PHONE_H = Math.round((PHONE_W * 1920) / 1080);

/**
 * A phone showing real app screens (1080 × 1920 renders from apps/web/brand/assets). `screens`
 * crossfade at their `from` frame over 15 frames with a 4 px blur (DESIGN.md §5 `blur`).
 */
export function Phone({
  screens,
  style,
  dim = 0,
  children,
}: {
  screens: { src: string; from: number }[];
  style?: CSSProperties;
  dim?: number;
  children?: ReactNode;
}) {
  const frame = useCurrentFrame();
  return (
    <div
      style={{
        position: 'absolute',
        width: PHONE_W + 28,
        height: PHONE_H + 28,
        padding: 14,
        borderRadius: 86,
        background: '#050907',
        boxShadow: `0 0 0 2px ${C.borderSubtle}, 0 40px 90px rgba(0,0,0,0.55)`,
        ...style,
      }}
    >
      <div
        style={{
          position: 'relative',
          width: PHONE_W,
          height: PHONE_H,
          borderRadius: 72,
          overflow: 'hidden',
          background: C.bg,
        }}
      >
        {screens.map((s, i) => {
          const next = screens[i + 1];
          const fadeIn =
            i === 0
              ? 1
              : interpolate(frame, [s.from, s.from + 15], [0, 1], {
                  extrapolateLeft: 'clamp',
                  extrapolateRight: 'clamp',
                });
          const fadeOut = next
            ? interpolate(frame, [next.from + 8, next.from + 15], [1, 0], {
                extrapolateLeft: 'clamp',
                extrapolateRight: 'clamp',
              })
            : 1;
          const blur =
            i === 0
              ? 0
              : interpolate(frame, [s.from, s.from + 15], [4, 0], {
                  extrapolateLeft: 'clamp',
                  extrapolateRight: 'clamp',
                });
          if (fadeIn <= 0 || fadeOut <= 0) return null;
          return (
            <Img
              key={s.src}
              src={staticFile(s.src)}
              style={{
                position: 'absolute',
                inset: 0,
                width: '100%',
                height: '100%',
                opacity: fadeIn * fadeOut,
                filter: blur > 0 ? `blur(${blur}px)` : undefined,
              }}
            />
          );
        })}
        {dim > 0 ? (
          <div style={{ position: 'absolute', inset: 0, background: '#000', opacity: dim }} />
        ) : null}
        {children}
      </div>
    </div>
  );
}

// ---- Teemo ----------------------------------------------------------------------------------

/** Teemo from the app's own art (teemo-sitting.svg), with the dark-mode 3 px outline (DESIGN.md §7). */
export function Teemo({
  size,
  hopAt,
  style,
}: {
  size: number;
  hopAt?: number[];
  style?: CSSProperties;
}) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  let lift = 0;
  let squash = 1;
  for (const at of hopAt ?? []) {
    if (frame < at || frame > at + 50) continue;
    const s = spring({ frame: frame - at, fps, config: SPRING.teemo });
    const arc = Math.sin(Math.min(1, (frame - at) / 22) * Math.PI);
    lift = Math.max(lift, arc * size * 0.14);
    squash = 1 + (1 - s) * 0.05;
  }
  const o = C.teemoOutline;
  return (
    <Img
      src={staticFile('teemo-sitting.svg')}
      style={{
        width: size,
        height: size,
        transform: `translateY(${-lift}px) scaleY(${squash})`,
        transformOrigin: '50% 92%',
        filter: `drop-shadow(3px 0 0 ${o}) drop-shadow(-3px 0 0 ${o}) drop-shadow(0 3px 0 ${o}) drop-shadow(0 -3px 0 ${o})`,
        ...style,
      }}
    />
  );
}

// ---- The map --------------------------------------------------------------------------------

type Pt = [number, number];
export interface Park {
  width: number;
  height: number;
  start: Pt;
  loops: Record<'20' | '40' | '60', { lengthM: number; pts: Pt[] }>;
  paths: Pt[][];
}

/** Loads park.json (the site's Clapham Common data: real footpaths and three routed loops). */
export function usePark(): Park | null {
  const [park, setPark] = useState<Park | null>(null);
  const [handle] = useState(() => delayRender('park'));
  useEffect(() => {
    fetch(staticFile('park.json'))
      .then((r) => r.json() as Promise<Park>)
      .then((p) => {
        setPark(p);
        continueRender(handle);
      })
      .catch(() => continueRender(handle));
  }, [handle]);
  return park;
}

/** The park mask (R green, G water, B built) recoloured with the dark map tokens, once. */
function MapBase({ park }: { park: Park }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [handle] = useState(() => delayRender('map mask'));
  useEffect(() => {
    const img = new Image();
    img.onload = () => {
      const c = ref.current;
      const ctx = c?.getContext('2d');
      if (!c || !ctx) return continueRender(handle);
      c.width = img.width;
      c.height = img.height;
      ctx.drawImage(img, 0, 0);
      const data = ctx.getImageData(0, 0, c.width, c.height);
      const hex = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
      const [land, park, wood, water, built] = [
        C.mapLand,
        C.mapPark,
        C.mapWood,
        C.mapWater,
        '#212D26',
      ].map(hex);
      const mix = (a: number[], b: number[], t: number) => a.map((v, i) => v + (b[i]! - v) * t);
      for (let i = 0; i < data.data.length; i += 4) {
        const g = data.data[i]! / 255;
        const w = data.data[i + 1]! / 255;
        const b = data.data[i + 2]! / 255;
        let col = mix(land!, built!, b * 0.75);
        col = mix(col, park!, Math.min(1, Math.max(0, (g - 0.2) / 0.4)));
        col = mix(col, wood!, Math.min(1, Math.max(0, (g - 0.75) / 0.25)));
        col = mix(col, water!, Math.min(1, Math.max(0, (w - 0.25) / 0.45)));
        data.data[i] = col[0]!;
        data.data[i + 1] = col[1]!;
        data.data[i + 2] = col[2]!;
        data.data[i + 3] = 255;
      }
      ctx.putImageData(data, 0, 0);
      continueRender(handle);
    };
    img.onerror = () => continueRender(handle);
    img.src = staticFile('map-mask.webp');
  }, [handle]);
  return (
    <canvas
      ref={ref}
      style={{
        position: 'absolute',
        left: 0,
        top: 0,
        width: park.width,
        height: park.height,
        filter: 'blur(3px)',
      }}
    />
  );
}

const linePath = (pts: Pt[]) => pts.map((p, i) => `${i ? 'L' : 'M'}${p[0]} ${p[1]}`).join('');

/**
 * Clapham Common as on the site's living map: the park, its real footpaths, and loops drawing
 * themselves (DESIGN.md §5: 1.6 s ease-in-out; `route` on a `bg` casing, a mint start dot).
 * `view` is the map point at the frame's centre and the scale in px per metre.
 */
export function MapView({
  park,
  routes,
  view,
}: {
  park: Park;
  routes: { loop: '20' | '40' | '60'; drawAt: number; fadeAt?: number }[];
  view: { cx: number; cy: number; scale: number };
}) {
  const frame = useCurrentFrame();
  const paths = useMemo(() => park.paths.map(linePath).join(''), [park]);
  const W = 1080;
  const H = 1920;
  return (
    <div style={{ position: 'absolute', inset: 0, overflow: 'hidden', background: C.bg }}>
      <div
        style={{
          position: 'absolute',
          left: 0,
          top: 0,
          width: park.width,
          height: park.height,
          transformOrigin: '0 0',
          transform: `translate(${W / 2 - view.cx * view.scale}px, ${H / 2 - view.cy * view.scale}px) scale(${view.scale})`,
        }}
      >
        <MapBase park={park} />
        <svg
          width={park.width}
          height={park.height}
          style={{ position: 'absolute', left: 0, top: 0 }}
        >
          <path
            d={paths}
            fill="none"
            stroke={C.mapRoad}
            strokeWidth={4 / view.scale}
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity={0.9}
          />
          {routes.map((r) => {
            const pts = park.loops[r.loop].pts;
            const closed = [...pts, pts[0]!];
            const d = linePath(closed);
            const t = interpolate(frame, [r.drawAt, r.drawAt + 96], [0, 1], {
              extrapolateLeft: 'clamp',
              extrapolateRight: 'clamp',
              easing: easeInOut,
            });
            const fade =
              r.fadeAt === undefined
                ? 1
                : interpolate(frame, [r.fadeAt, r.fadeAt + 12], [1, 0], {
                    extrapolateLeft: 'clamp',
                    extrapolateRight: 'clamp',
                  });
            if (t <= 0 || fade <= 0) return null;
            const dot = spring({ frame: frame - (r.drawAt + 90), fps: 60, config: SPRING.pop });
            const [sx, sy] = pts[0]!;
            const lw = 14 / view.scale;
            return (
              <g key={`${r.loop}-${r.drawAt}`} opacity={fade}>
                <path
                  d={d}
                  pathLength={1}
                  strokeDasharray="1 1"
                  strokeDashoffset={1 - t}
                  fill="none"
                  stroke={C.bg}
                  strokeWidth={lw * 1.9}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <path
                  d={d}
                  pathLength={1}
                  strokeDasharray="1 1"
                  strokeDashoffset={1 - t}
                  fill="none"
                  stroke={C.route}
                  strokeWidth={lw}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <circle
                  cx={sx}
                  cy={sy}
                  r={(13 / view.scale) * dot}
                  fill={C.primary}
                  stroke={C.bg}
                  strokeWidth={5 / view.scale}
                />
              </g>
            );
          })}
        </svg>
      </div>
      {/* Fade the map's edges into the background, as the site does. */}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          background: `radial-gradient(120% 70% at 50% 45%, transparent 45%, ${C.bg} 100%)`,
        }}
      />
    </div>
  );
}
