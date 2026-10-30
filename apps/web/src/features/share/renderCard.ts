// Share card renderer (T17, DESIGN.md section 8, SPEC F7).
//
// Canvas 2D only, never a DOM screenshot. 1080x1920 cards in 3 layouts x 2
// styles, plus a transparent sticker for Instagram's ADD_TO_STORY.
//
// What a card may contain, and nothing else:
//   - the "offlead" wordmark and the walk date
//   - the walk time, distance, steps and % green
//   - the route as an abstract line fitted to its own bounding box, with the
//     first and last 200 m trimmed off and no start marker (privacy)
//   - Teemo as a sticker with an outline (T25), drawn from the same path data
//     as the app's Teemo component (ui/teemo), with Path2D: never an image
//   - the user's own photo, full-bleed, in the photo style
// Never map tiles, coordinates or place names. This file makes no network
// requests, imports no map code and draws no images except the user's photo
// (and, for the summary's draw-in, a copy of its own card: renderCardIntro).
import type { Line } from '@offlead/core';
import { cardText, type CardText, type StatText } from './cardText';
import { DEFAULT_PRIVACY_TRIM_METERS, routePolyline, type Pt, type Rect } from './routeGeometry';
import type { CardLayout, CardStyle, ShareCardData, Units } from './shareTypes';
import { drawTeemo, readTeemoPalette, type TeemoPalette } from '../../ui/teemo/canvas';

export {
  allowedCardStrings,
  cardText,
  describeCard,
  formatDate,
  formatDistance,
  formatTimeParts,
  localDateStamp,
  type CardText,
  type StatText,
  type TimePart,
} from './cardText';
export {
  DEFAULT_PRIVACY_TRIM_METERS,
  fitLine,
  lineLengthM,
  routePolyline,
  simplify,
  trimLine,
  type Pt,
  type Rect,
} from './routeGeometry';

export const CARD_WIDTH = 1080;
export const CARD_HEIGHT = 1920;
export const STICKER_WIDTH = 1080;
export const STICKER_HEIGHT = 960;

/** Instagram covers about the top 250 px and the bottom 300 px with its own UI. */
export const SAFE_TOP = 250;
export const SAFE_BOTTOM = 1620;

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
export type CardCanvas = HTMLCanvasElement | OffscreenCanvas;
/** The user's own photo: an ImageBitmap, an <img> or another canvas. */
export type CardPhoto = CanvasImageSource;

/** Colours and font stacks, read from the design tokens (styles/tokens.css). */
export interface CardTokens {
  bg: string;
  lip: string;
  ink: string;
  scrim: string;
  outline: string;
  scrimTop: string;
  /** Strongest opacity of the top scrim on photo cards. */
  scrimTopAlpha: number;
  fontDisplay: string;
  fontBody: string;
  /** Teemo's coat colours (`--ol-teemo-*`); read from the document when left out. */
  teemo?: TeemoPalette;
}

interface CommonOptions {
  units?: Units;
  /** Render into this canvas (for a live preview) instead of creating one. */
  canvas?: CardCanvas;
  tokens?: CardTokens;
  /** Time zone for the date; defaults to the device's. */
  timeZone?: string;
  /**
   * Metres cut off the start and the end of the route before it is drawn, so
   * the shape of the walk's first and last stretch (home) is not shared.
   * Default 200; 0 draws the whole route.
   */
  privacyTrimMeters?: number;
}

export interface RenderOptions extends CommonOptions {
  layout: CardLayout;
  style: CardStyle;
  /** Used by the photo style; without one the photo style falls back to the graphic background. */
  photo?: CardPhoto | null;
}

export type StickerOptions = CommonOptions;

// ---------------------------------------------------------------------------
// Tokens and fonts
// ---------------------------------------------------------------------------

function expandHex(value: string): string | null {
  const v = value.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(v)) return v;
  if (/^#[0-9a-f]{3}$/.test(v)) return `#${v[1]}${v[1]}${v[2]}${v[2]}${v[3]}${v[3]}`;
  return null;
}

/** Any opaque CSS colour (a minifier may rewrite a hex to a name) as #rrggbb. */
function toHex(value: string): string {
  const direct = expandHex(value);
  if (direct) return direct;
  if (typeof document !== 'undefined') {
    const probe = document.createElement('canvas').getContext('2d');
    if (probe) {
      probe.fillStyle = value;
      const resolved = expandHex(String(probe.fillStyle));
      if (resolved) return resolved;
    }
  }
  throw new Error(`Share card token is not an opaque colour: ${value}`);
}

/** Reads the --ol-share-* colours and the font stacks from the live document. */
export function readCardTokens(el: Element = document.documentElement): CardTokens {
  const cs = getComputedStyle(el);
  const get = (name: string) => {
    const v = cs.getPropertyValue(name).trim();
    if (!v) throw new Error(`Missing design token ${name}`);
    return v;
  };
  const alpha = Number.parseFloat(get('--ol-share-scrim-top-alpha'));
  return {
    bg: toHex(get('--ol-share-bg')),
    lip: toHex(get('--ol-share-lip')),
    ink: toHex(get('--ol-share-ink')),
    scrim: toHex(get('--ol-share-scrim')),
    outline: toHex(get('--ol-share-outline')),
    scrimTop: toHex(get('--ol-share-scrim-top')),
    scrimTopAlpha: Number.isFinite(alpha) ? alpha : 0.65,
    fontDisplay: get('--ol-font-display'),
    fontBody: get('--ol-font-body'),
    teemo: readTeemoPalette(el),
  };
}

/** #rrggbb plus an alpha (0..1) as #rrggbbaa. */
function withAlpha(hex: string, alpha: number): string {
  const a = Math.round(Math.min(1, Math.max(0, alpha)) * 255);
  return `${hex}${a.toString(16).padStart(2, '0')}`;
}

/** Characters the card draws, so the right font subsets are loaded. */
const FONT_SAMPLE = '0123456789 .,:%·minhkstepsgrenoffleadTm';
export const FONT_TIMEOUT_MS = 2000;

/**
 * Waits for the display and body fonts (SPEC F7: render after fonts load), but
 * never for long: after `timeoutMs`, or if loading throws, the card is drawn
 * in the fallback stacks (`ui-rounded` / `system-ui`) rather than not at all.
 * Resolves true when all three faces are really available.
 */
export async function loadCardFonts(
  tokens: CardTokens,
  timeoutMs = FONT_TIMEOUT_MS,
): Promise<boolean> {
  if (typeof document === 'undefined' || !document.fonts) return false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      (async () => {
        await Promise.all([
          document.fonts.load(`900 200px ${tokens.fontDisplay}`, FONT_SAMPLE),
          document.fonts.load(`800 60px ${tokens.fontDisplay}`, FONT_SAMPLE),
          document.fonts.load(`600 48px ${tokens.fontBody}`, FONT_SAMPLE),
        ]);
        await document.fonts.ready;
      })(),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, timeoutMs);
      }),
    ]);
  } catch {
    // Fall through to the check: a failed load means the fallback stack is used.
  } finally {
    clearTimeout(timer);
  }
  try {
    return (
      document.fonts.check(`900 20px ${tokens.fontDisplay}`, '41') &&
      document.fonts.check(`800 20px ${tokens.fontDisplay}`, 'min') &&
      document.fonts.check(`600 20px ${tokens.fontBody}`, '2.9 km')
    );
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Drawing helpers
// ---------------------------------------------------------------------------

interface Scene {
  ctx: Ctx;
  t: CardTokens;
  text: CardText;
  /** Drawn over a photo (the photo style or the sticker): translucent tiles and shadowed text. */
  overlay: boolean;
  /** The sticker lands on any photo, so it gets the strongest shadow. */
  sticker: boolean;
  trimM: number;
  width: number;
}

type Align = 'left' | 'center' | 'right';

function setLetterSpacing(ctx: Ctx, px: number) {
  if ('letterSpacing' in ctx) ctx.letterSpacing = `${px}px`;
}

function drawText(
  s: Scene,
  value: string,
  x: number,
  y: number,
  o: { font: string; size: number; weight: number; align?: Align; alpha?: number; track?: number },
) {
  const { ctx } = s;
  const family = o.font === 'display' ? s.t.fontDisplay : s.t.fontBody;
  ctx.font = `${o.weight} ${o.size}px ${family}`;
  ctx.textAlign = o.align ?? 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = s.t.ink;
  ctx.globalAlpha = o.alpha ?? 1;
  setLetterSpacing(ctx, o.track ?? 0);
  const passes = s.sticker ? 2 : 1;
  for (let i = 0; i < passes; i++) {
    if (s.overlay) {
      // A soft shadow keeps white text legible over any part of a photo.
      ctx.shadowColor = withAlpha(s.t.scrim, s.sticker ? 0.9 : 0.7);
      ctx.shadowBlur = s.sticker
        ? Math.min(20, Math.max(10, o.size * 0.12))
        : Math.max(10, o.size * 0.16);
      ctx.shadowOffsetY = 2;
    }
    ctx.fillText(value, x, y);
  }
  ctx.shadowColor = withAlpha(s.t.scrim, 0);
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  ctx.globalAlpha = 1;
  setLetterSpacing(ctx, 0);
}

function measure(
  s: Scene,
  value: string,
  font: string,
  weight: number,
  size: number,
  track = 0,
): number {
  const family = font === 'display' ? s.t.fontDisplay : s.t.fontBody;
  s.ctx.font = `${weight} ${size}px ${family}`;
  setLetterSpacing(s.ctx, track);
  const width = s.ctx.measureText(value).width;
  setLetterSpacing(s.ctx, 0);
  return width;
}

const MARGIN = 90;
const STICKER_MARGIN = 60;
/** The stats line: Figtree 600, never below this on the layouts that use it at full width. */
const STATS_LINE_SIZE = 56;

/** "offlead" wordmark and, on cards, the walk date in solid white. */
function drawHeader(
  s: Scene,
  baseline: number,
  margin: number,
  wordmarkSize: number,
  date: boolean,
) {
  drawText(s, s.text.wordmark, margin, baseline, {
    font: 'display',
    size: wordmarkSize,
    weight: 900,
  });
  if (date) {
    drawText(s, s.text.date, s.width - margin, baseline, {
      font: 'body',
      size: 40,
      weight: 600,
      align: 'right',
    });
  }
}

/**
 * The walk time: Nunito 900, with the unit smaller beside each number. Shrinks
 * to fit `maxWidth`; returns the size used.
 */
function drawTime(
  s: Scene,
  x: number,
  baseline: number,
  size: number,
  maxWidth: number,
  align: 'left' | 'center',
): number {
  const unitScale = 0.34;
  const measureAll = (px: number) => {
    const pieces = s.text.time.map((p) => ({
      value: measure(s, p.value, 'display', 900, px, -0.01 * px),
      unit: measure(s, p.unit, 'display', 800, px * unitScale),
    }));
    const inner = px * 0.1;
    const between = px * 0.22;
    const total =
      pieces.reduce((sum, p) => sum + p.value + inner + p.unit, 0) + between * (pieces.length - 1);
    return { pieces, inner, between, total };
  };
  let px = size;
  let m = measureAll(px);
  if (m.total > maxWidth) {
    px = (px * maxWidth) / m.total;
    m = measureAll(px);
  }
  let cursor = align === 'center' ? x - m.total / 2 : x;
  s.text.time.forEach((part, i) => {
    const piece = m.pieces[i];
    if (!piece) return;
    drawText(s, part.value, cursor, baseline, {
      font: 'display',
      size: px,
      weight: 900,
      track: -0.01 * px,
    });
    cursor += piece.value + m.inner;
    drawText(s, part.unit, cursor, baseline, {
      font: 'display',
      size: px * unitScale,
      weight: 800,
    });
    cursor += piece.unit + m.between;
  });
  return px;
}

/** "2.9 km · 4,512 steps · 62% green" in Figtree 600, dots drawn as shapes. */
function drawStatsLine(
  s: Scene,
  x: number,
  baseline: number,
  size: number,
  maxWidth: number,
  align: 'left' | 'center',
) {
  const items = [s.text.distance, s.text.steps, s.text.green].map((st) => `${st.value} ${st.unit}`);
  const widthAt = (px: number) => {
    const text = items.reduce((sum, item) => sum + measure(s, item, 'body', 600, px), 0);
    const gap = px * 0.5;
    return { gap, total: text + 2 * (2 * gap + px * 0.14) };
  };
  let px = size;
  let w = widthAt(px);
  if (w.total > maxWidth) {
    px = (px * maxWidth) / w.total;
    w = widthAt(px);
  }
  let cursor = align === 'center' ? x - w.total / 2 : x;
  items.forEach((item, i) => {
    drawText(s, item, cursor, baseline, { font: 'body', size: px, weight: 600 });
    cursor += measure(s, item, 'body', 600, px);
    if (i < items.length - 1) {
      const r = px * 0.07;
      s.ctx.fillStyle = s.t.ink;
      s.ctx.globalAlpha = 0.8;
      s.ctx.beginPath();
      s.ctx.arc(cursor + w.gap + r, baseline - px * 0.3, r, 0, Math.PI * 2);
      s.ctx.fill();
      s.ctx.globalAlpha = 1;
      cursor += 2 * w.gap + 2 * r;
    }
  });
}

/** The first `fraction` (0..1) of a polyline, by length: the route part-way through drawing in. */
export function polylineHead(pts: Pt[], fraction: number): Pt[] {
  if (fraction >= 1 || pts.length < 2) return pts;
  if (fraction <= 0) return [];
  const seg: number[] = [];
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1] as Pt;
    const b = pts[i] as Pt;
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    seg.push(d);
    total += d;
  }
  let left = total * fraction;
  const out: Pt[] = [pts[0] as Pt];
  for (let i = 1; i < pts.length; i++) {
    const d = seg[i - 1] as number;
    const a = pts[i - 1] as Pt;
    const b = pts[i] as Pt;
    if (d >= left) {
      const k = d > 0 ? left / d : 0;
      out.push([a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k]);
      return out;
    }
    out.push(b);
    left -= d;
  }
  return out;
}

/**
 * The route: white line on a primary-lip casing, round caps and joins. The
 * first and last stretch are trimmed (privacy) and there is no start marker.
 * A `fraction` below 1 draws only the first part of it (the summary's draw-in).
 */
function drawRoute(s: Scene, line: Line, rect: Rect, widthScale = 1, fraction = 1) {
  if (fraction <= 0) return;
  const lineWidth = 18 * widthScale;
  const casing = 11 * widthScale;
  const pts: Pt[] = polylineHead(
    routePolyline(line, rect, lineWidth / 2 + casing + 4, s.trimM),
    fraction,
  );
  const first = pts[0];
  if (!first || pts.length < 2) return;
  const { ctx } = s;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const path = () => {
    ctx.beginPath();
    ctx.moveTo(first[0], first[1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo((pts[i] as Pt)[0], (pts[i] as Pt)[1]);
  };
  path();
  ctx.strokeStyle = s.t.lip;
  ctx.lineWidth = lineWidth + casing * 2;
  if (s.sticker) {
    // A glow so the route reads on any photo.
    ctx.shadowColor = withAlpha(s.t.scrim, 0.7);
    ctx.shadowBlur = 18;
  }
  ctx.stroke();
  ctx.shadowColor = withAlpha(s.t.scrim, 0);
  ctx.shadowBlur = 0;
  path();
  ctx.strokeStyle = s.t.ink;
  ctx.lineWidth = lineWidth;
  ctx.stroke();
}

/** Teemo's colours: from the tokens, else from the document (never throws). */
function teemoPalette(t: CardTokens): TeemoPalette {
  if (t.teemo) return t.teemo;
  if (typeof document !== 'undefined') return readTeemoPalette();
  return { outline: t.outline } as TeemoPalette;
}

/**
 * Teemo celebrating the walk, as a sticker: the coat outlined in
 * `share-outline` (DESIGN.md sections 7 and 8), sitting on the bottom of
 * `rect` and centred across it.
 */
function drawTeemoSticker(s: Scene, rect: Rect) {
  const size = Math.min(rect.w, rect.h);
  drawTeemo(
    s.ctx,
    'celebrate',
    { x: rect.x + (rect.w - size) / 2, y: rect.y + rect.h - size, size },
    { ...teemoPalette(s.t), outline: s.t.outline },
    { outline: Math.max(4, size * 0.028) },
  );
}

// ---------------------------------------------------------------------------
// Layouts. Each is drawn in its own coordinates (y = 0 at the top of the
// block) and `height` is the block's height, so it can be centred in the
// safe area. Small Teemo sits bottom-right on Route and Stats alike.
// ---------------------------------------------------------------------------

/**
 * Which parts of a layout to draw. The whole card is all three; the summary's
 * draw-in renders the plate once and then only the route (part of it) and the
 * numbers on top, each frame.
 */
interface Parts {
  /** Everything that does not move: the header, Teemo, the Teemo layout's badge. */
  plate: boolean;
  /** How much of the route, 0..1 (0: none). */
  route: number;
  /** The time and the stats. */
  numbers: boolean;
}

const WHOLE: Parts = { plate: true, route: 1, numbers: true };

interface LayoutDef {
  height: number;
  draw: (s: Scene, line: Line, parts: Parts) => void;
}

const SMALL_SLOT = 200;
const slotAt = (y: number): Rect => ({
  x: CARD_WIDTH - MARGIN - SMALL_SLOT,
  y,
  w: SMALL_SLOT,
  h: SMALL_SLOT,
});

const layoutRoute: LayoutDef = {
  height: 1330,
  draw(s, line, p) {
    if (p.plate) drawHeader(s, 56, MARGIN, 64, true);
    drawRoute(s, line, { x: MARGIN, y: 130, w: 900, h: 820 }, 1, p.route);
    if (p.numbers) drawTime(s, MARGIN, 1200, 200, 610, 'left');
    if (p.plate) drawTeemoSticker(s, slotAt(1020));
    if (p.numbers) drawStatsLine(s, MARGIN, 1310, STATS_LINE_SIZE, 900, 'left');
  },
};

const layoutStats: LayoutDef = {
  height: 1215,
  draw(s, line, p) {
    if (p.plate) drawHeader(s, 56, MARGIN, 64, true);
    drawRoute(s, line, { x: MARGIN, y: 130, w: 900, h: 400 }, 0.85, p.route);
    if (p.numbers) drawTime(s, MARGIN, 900, 340, 640, 'left');
    if (p.plate) drawTeemoSticker(s, slotAt(740));
    if (!p.numbers) return;
    const columns: Array<[StatText, number]> = [
      [s.text.distance, 240],
      [s.text.steps, 540],
      [s.text.green, 840],
    ];
    for (const [stat, cx] of columns) {
      let px = 100;
      const w = measure(s, stat.value, 'display', 900, px);
      if (w > 280) px = (px * 280) / w;
      drawText(s, stat.value, cx, 1130, {
        font: 'display',
        size: px,
        weight: 900,
        align: 'center',
      });
      drawText(s, stat.unit, cx, 1200, { font: 'body', size: 52, weight: 600, align: 'center' });
    }
  },
};

const layoutTeemo: LayoutDef = {
  height: 1155,
  draw(s, line, p) {
    // The route sits in a round badge beside the tile, clear of it.
    const centre = { x: 820, y: 450 };
    if (p.plate) {
      drawHeader(s, 56, MARGIN, 64, true);
      drawTeemoSticker(s, { x: MARGIN, y: 130, w: 540, h: 640 });
      const { ctx } = s;
      ctx.beginPath();
      ctx.arc(centre.x, centre.y, 170, 0, Math.PI * 2);
      ctx.fillStyle = s.overlay ? withAlpha(s.t.scrim, 0.9) : s.t.lip;
      ctx.fill();
      ctx.lineWidth = 4;
      ctx.strokeStyle = s.t.outline;
      ctx.stroke();
    }
    drawRoute(s, line, { x: centre.x - 120, y: centre.y - 120, w: 240, h: 240 }, 0.5, p.route);
    if (p.numbers) drawTime(s, s.width / 2, 1030, 200, 900, 'center');
    if (p.numbers) drawStatsLine(s, s.width / 2, 1140, STATS_LINE_SIZE, 900, 'center');
  },
};

const layouts: Record<CardLayout, LayoutDef> = {
  route: layoutRoute,
  stats: layoutStats,
  teemo: layoutTeemo,
};

/** Where the block starts. Graphic cards and the stats-hero centre in the safe area. */
function blockTop(layout: CardLayout, style: CardStyle, height: number): number {
  if (style === 'graphic' || layout === 'stats') {
    return SAFE_TOP + (SAFE_BOTTOM - SAFE_TOP - height) / 2;
  }
  // Photo cards keep the wordmark near the top and the text low, on the gradient.
  return 264;
}

// ---------------------------------------------------------------------------
// Backgrounds
// ---------------------------------------------------------------------------

function sourceSize(img: CanvasImageSource): { w: number; h: number } {
  const any = img as {
    naturalWidth?: number;
    naturalHeight?: number;
    videoWidth?: number;
    videoHeight?: number;
    width?: number | { baseVal: { value: number } };
    height?: number | { baseVal: { value: number } };
  };
  const num = (v: unknown) => (typeof v === 'number' ? v : 0);
  return {
    w: num(any.naturalWidth) || num(any.videoWidth) || num(any.width) || 1,
    h: num(any.naturalHeight) || num(any.videoHeight) || num(any.height) || 1,
  };
}

/** The photo, cropped to fill the whole card (object-fit: cover), with the scrims. */
function drawPhoto(ctx: Ctx, t: CardTokens, photo: CardPhoto, width: number, height: number) {
  const { w, h } = sourceSize(photo);
  const scale = Math.max(width / w, height / h);
  const sw = width / scale;
  const sh = height / scale;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(photo, (w - sw) / 2, (h - sh) / 2, sw, sh, 0, 0, width, height);
  // DESIGN.md section 8 bottom gradient: rgba(12,20,16,0) -> rgba(12,20,16,.7).
  const bottom = ctx.createLinearGradient(0, height * 0.3, 0, height);
  bottom.addColorStop(0, withAlpha(t.scrim, 0));
  bottom.addColorStop(1, withAlpha(t.scrim, 0.7));
  ctx.fillStyle = bottom;
  ctx.fillRect(0, height * 0.3, width, height * 0.7);
  // A stronger top scrim keeps the wordmark and date legible on a bright sky.
  const top = ctx.createLinearGradient(0, 0, 0, 450);
  top.addColorStop(0, withAlpha(t.scrimTop, t.scrimTopAlpha));
  top.addColorStop(0.6, withAlpha(t.scrimTop, t.scrimTopAlpha * 0.7));
  top.addColorStop(1, withAlpha(t.scrimTop, 0));
  ctx.fillStyle = top;
  ctx.fillRect(0, 0, width, 450);
}

// ---------------------------------------------------------------------------
// Entry points
// ---------------------------------------------------------------------------

function makeCanvas(width: number, height: number, into?: CardCanvas): CardCanvas {
  const canvas =
    into ??
    (typeof document !== 'undefined'
      ? document.createElement('canvas')
      : new OffscreenCanvas(width, height));
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function context(canvas: CardCanvas): Ctx {
  const ctx = canvas.getContext('2d') as Ctx | null;
  if (!ctx) throw new Error('Canvas 2D is not available');
  return ctx;
}

/** Draws `parts` of a card into `ctx`, over its background when `background`. */
function drawCard(
  ctx: Ctx,
  tokens: CardTokens,
  data: ShareCardData,
  opts: RenderOptions,
  parts: Parts,
  background: boolean,
) {
  const usePhoto = opts.style === 'photo' && !!opts.photo;
  if (background) {
    if (usePhoto && opts.photo) {
      drawPhoto(ctx, tokens, opts.photo, CARD_WIDTH, CARD_HEIGHT);
    } else {
      ctx.fillStyle = tokens.bg;
      ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);
    }
  }
  const scene: Scene = {
    ctx,
    t: tokens,
    text: cardText(data, opts.units ?? 'km', opts.timeZone),
    overlay: usePhoto,
    sticker: false,
    trimM: opts.privacyTrimMeters ?? DEFAULT_PRIVACY_TRIM_METERS,
    width: CARD_WIDTH,
  };
  const layout = layouts[opts.layout];
  ctx.save();
  ctx.translate(0, blockTop(opts.layout, usePhoto ? 'photo' : 'graphic', layout.height));
  layout.draw(scene, data.line, parts);
  ctx.restore();
}

/** Renders one 1080x1920 card. Waits for the fonts first (at most two seconds). */
export async function renderCard(data: ShareCardData, opts: RenderOptions): Promise<CardCanvas> {
  const tokens = opts.tokens ?? readCardTokens();
  await loadCardFonts(tokens);
  const canvas = makeCanvas(CARD_WIDTH, CARD_HEIGHT, opts.canvas);
  const ctx = context(canvas);
  ctx.clearRect(0, 0, CARD_WIDTH, CARD_HEIGHT);
  drawCard(ctx, tokens, data, opts, WHOLE, true);
  return canvas;
}

/** The walk's numbers at `progress` (0..1) of their count-up. */
export function countedTo(data: ShareCardData, progress: number): ShareCardData {
  const k = Math.min(1, Math.max(0, progress));
  return {
    ...data,
    durationSec: data.durationSec * k,
    distanceM: data.distanceM * k,
    stepsEst: data.stepsEst * k,
    greenShare: data.greenShare * k,
  };
}

/** A card drawing itself in (the summary, DESIGN.md section 5). */
export interface CardIntro {
  /**
   * Draws the card with `route` (0..1) of its route and its numbers at `numbers` (0..1) of
   * their count-up: the plate copied in, then only the route and the numbers drawn on top.
   */
  frame(route: number, numbers: number): void;
}

/**
 * Prepares the draw-in of one card into `opts.canvas`: renders its plate (everything but the
 * route and the numbers) once, off screen, and draws the first frame (no route, zeros). Each
 * `frame()` after that is a copy of the plate plus a few strokes and words, so an animation
 * never re-renders the card. End on `renderCard` for the card's own pixels.
 */
export async function renderCardIntro(
  data: ShareCardData,
  opts: RenderOptions & { canvas: CardCanvas },
): Promise<CardIntro> {
  const tokens = opts.tokens ?? readCardTokens();
  await loadCardFonts(tokens);
  const plate = makeCanvas(CARD_WIDTH, CARD_HEIGHT);
  drawCard(context(plate), tokens, data, opts, { plate: true, route: 0, numbers: false }, true);
  const canvas = makeCanvas(CARD_WIDTH, CARD_HEIGHT, opts.canvas);
  const ctx = context(canvas);
  const frame = (route: number, numbers: number) => {
    ctx.clearRect(0, 0, CARD_WIDTH, CARD_HEIGHT);
    ctx.drawImage(plate, 0, 0);
    const parts: Parts = { plate: false, route, numbers: true };
    drawCard(ctx, tokens, countedTo(data, numbers), opts, parts, false);
  };
  frame(0, 0);
  return { frame };
}

/**
 * The Instagram sticker: a transparent PNG to place over any photo in
 * Instagram. White route and stats with a dark casing and shadow, and the
 * small Teemo sticker. No panel, no background, no date.
 */
export async function renderSticker(
  data: ShareCardData,
  opts: StickerOptions = {},
): Promise<CardCanvas> {
  const tokens = opts.tokens ?? readCardTokens();
  await loadCardFonts(tokens);
  const canvas = makeCanvas(STICKER_WIDTH, STICKER_HEIGHT, opts.canvas);
  const ctx = context(canvas);
  ctx.clearRect(0, 0, STICKER_WIDTH, STICKER_HEIGHT);
  const s: Scene = {
    ctx,
    t: tokens,
    text: cardText(data, opts.units ?? 'km', opts.timeZone),
    overlay: true,
    sticker: true,
    trimM: opts.privacyTrimMeters ?? DEFAULT_PRIVACY_TRIM_METERS,
    width: STICKER_WIDTH,
  };
  drawHeader(s, 84, STICKER_MARGIN, 48, false);
  drawRoute(s, data.line, { x: STICKER_MARGIN, y: 130, w: 960, h: 440 });
  drawTime(s, STICKER_MARGIN, 800, 200, 700, 'left');
  drawTeemoSticker(s, {
    x: STICKER_WIDTH - STICKER_MARGIN - SMALL_SLOT,
    y: 640,
    w: SMALL_SLOT,
    h: SMALL_SLOT,
  });
  drawStatsLine(s, STICKER_MARGIN, 920, STATS_LINE_SIZE, 960, 'left');
  return canvas;
}

/** PNG bytes of a rendered canvas. */
export function canvasToBlob(canvas: CardCanvas): Promise<Blob> {
  if ('convertToBlob' in canvas) return canvas.convertToBlob({ type: 'image/png' });
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('Could not encode the image'))),
      'image/png',
    );
  });
}
