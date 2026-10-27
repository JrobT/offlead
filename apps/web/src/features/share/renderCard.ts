// Share card renderer (T17, DESIGN.md section 8, SPEC F7).
//
// Canvas 2D only, never a DOM screenshot. 1080x1920 cards in 3 layouts x 2
// styles, plus a transparent sticker for Instagram's ADD_TO_STORY.
//
// What a card may contain, and nothing else:
//   - the "offlead" wordmark and the walk date
//   - the walk time, distance, steps and % green
//   - the route as an abstract line fitted to its own bounding box
//   - a placeholder slot labelled "Teemo" (the founder's art arrives in T25;
//     never draw mascot art here)
//   - the user's own photo, full-bleed, in the photo style
// Never map tiles, coordinates or place names. This file makes no network
// requests, imports no map code and draws no images except the user's photo.
import type { Line } from '@offlead/core';
import { shareStrings } from './shareStrings';
import type { CardLayout, CardStyle, ShareCardData, Units } from './shareTypes';

export const CARD_WIDTH = 1080;
export const CARD_HEIGHT = 1920;
export const STICKER_WIDTH = 1080;
export const STICKER_HEIGHT = 1240;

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
  fontDisplay: string;
  fontBody: string;
}

export interface RenderOptions {
  layout: CardLayout;
  style: CardStyle;
  units?: Units;
  /** Used by the photo style; without one the photo style falls back to the graphic background. */
  photo?: CardPhoto | null;
  /** Render into this canvas (for a live preview) instead of creating one. */
  canvas?: CardCanvas;
  tokens?: CardTokens;
  /** Time zone for the date; defaults to the device's. */
  timeZone?: string;
}

export interface StickerOptions {
  units?: Units;
  canvas?: CardCanvas;
  tokens?: CardTokens;
  timeZone?: string;
}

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
  return {
    bg: toHex(get('--ol-share-bg')),
    lip: toHex(get('--ol-share-lip')),
    ink: toHex(get('--ol-share-ink')),
    scrim: toHex(get('--ol-share-scrim')),
    outline: toHex(get('--ol-share-outline')),
    fontDisplay: get('--ol-font-display'),
    fontBody: get('--ol-font-body'),
  };
}

/** #rrggbb plus an alpha (0..1) as #rrggbbaa. */
function withAlpha(hex: string, alpha: number): string {
  const a = Math.round(Math.min(1, Math.max(0, alpha)) * 255);
  return `${hex}${a.toString(16).padStart(2, '0')}`;
}

/** Characters the card draws, so the right font subsets are loaded. */
const FONT_SAMPLE = '0123456789 .,:%·minhkstepsgrenoffleadTm';

/** Waits for the display and body fonts (SPEC F7: render after fonts load). */
export async function loadCardFonts(tokens: CardTokens): Promise<void> {
  if (typeof document === 'undefined' || !document.fonts) return;
  await Promise.all([
    document.fonts.load(`900 200px ${tokens.fontDisplay}`, FONT_SAMPLE),
    document.fonts.load(`800 60px ${tokens.fontDisplay}`, FONT_SAMPLE),
    document.fonts.load(`600 48px ${tokens.fontBody}`, FONT_SAMPLE),
  ]);
  await document.fonts.ready;
}

// ---------------------------------------------------------------------------
// Text content (exported so tests can state exactly what may be drawn)
// ---------------------------------------------------------------------------

export interface TimePart {
  value: string;
  unit: string;
}

export interface StatText {
  value: string;
  unit: string;
}

export interface CardText {
  wordmark: string;
  date: string;
  time: TimePart[];
  distance: StatText;
  steps: StatText;
  green: StatText;
  teemo: string;
}

export function formatTimeParts(durationSec: number): TimePart[] {
  const minutes = Math.max(0, Math.round(durationSec / 60));
  const { unitHours, unitMinutes } = shareStrings.card;
  if (minutes < 60) return [{ value: String(minutes), unit: unitMinutes }];
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  const parts: TimePart[] = [{ value: String(hours), unit: unitHours }];
  if (rest > 0) parts.push({ value: String(rest), unit: unitMinutes });
  return parts;
}

export function formatDistance(distanceM: number, units: Units): StatText {
  const amount = units === 'mi' ? distanceM / 1609.344 : distanceM / 1000;
  return { value: amount >= 100 ? amount.toFixed(0) : amount.toFixed(1), unit: units };
}

export function formatDate(startedAt: number, timeZone?: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    ...(timeZone ? { timeZone } : {}),
  }).format(startedAt);
}

export function cardText(data: ShareCardData, units: Units = 'km', timeZone?: string): CardText {
  const { unitSteps, unitGreen, wordmark, teemo } = shareStrings.card;
  const green = Math.round(Math.min(1, Math.max(0, data.greenShare)) * 100);
  return {
    wordmark,
    date: formatDate(data.startedAt, timeZone),
    time: formatTimeParts(data.durationSec),
    distance: formatDistance(data.distanceM, units),
    steps: {
      value: new Intl.NumberFormat('en-GB').format(Math.round(data.stepsEst)),
      unit: unitSteps,
    },
    green: { value: `${green}%`, unit: unitGreen },
    teemo,
  };
}

/** Every string the renderer may pass to fillText for this data. */
export function allowedCardStrings(text: CardText): Set<string> {
  const stats = [text.distance, text.steps, text.green];
  return new Set([
    text.wordmark,
    text.date,
    text.teemo,
    ...text.time.flatMap((p) => [p.value, p.unit]),
    ...stats.flatMap((s) => [s.value, s.unit, `${s.value} ${s.unit}`]),
  ]);
}

// ---------------------------------------------------------------------------
// Route geometry (abstract line, fitted to its own bounding box)
// ---------------------------------------------------------------------------

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
export type Pt = [x: number, y: number];

/** Perpendicular distance from p to the segment a-b. */
function segmentDistance(p: Pt, a: Pt, b: Pt): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.hypot(p[0] - a[0], p[1] - a[1]);
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

/** Ramer-Douglas-Peucker, iterative so long tracks cannot overflow the stack. */
export function simplify(points: Pt[], epsilon: number): Pt[] {
  if (points.length < 3) return points;
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack: Array<[number, number]> = [[0, points.length - 1]];
  while (stack.length) {
    const [lo, hi] = stack.pop() as [number, number];
    let worst = 0;
    let index = -1;
    for (let i = lo + 1; i < hi; i++) {
      const d = segmentDistance(points[i] as Pt, points[lo] as Pt, points[hi] as Pt);
      if (d > worst) {
        worst = d;
        index = i;
      }
    }
    if (index > -1 && worst > epsilon) {
      keep[index] = 1;
      stack.push([lo, index], [index, hi]);
    }
  }
  return points.filter((_, i) => keep[i] === 1);
}

/**
 * Projects the line to flat x/y (longitude scaled by cos(latitude) so the
 * shape is not stretched), scales it to fit `rect` with `inset` clear on every
 * side, and centres it. Only the line's own bounding box is used: where on
 * Earth it is never matters, and no coordinates survive in the output.
 */
export function fitLine(line: Line, rect: Rect, inset = 0): Pt[] {
  if (line.length === 0) return [];
  let minLng = Infinity;
  let maxLng = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;
  for (const [lng, lat] of line) {
    minLng = Math.min(minLng, lng);
    maxLng = Math.max(maxLng, lng);
    minLat = Math.min(minLat, lat);
    maxLat = Math.max(maxLat, lat);
  }
  const kx = Math.cos((((minLat + maxLat) / 2) * Math.PI) / 180);
  const bw = (maxLng - minLng) * kx;
  const bh = maxLat - minLat;
  const availW = Math.max(1, rect.w - 2 * inset);
  const availH = Math.max(1, rect.h - 2 * inset);
  const scale = Math.min(bw > 0 ? availW / bw : Infinity, bh > 0 ? availH / bh : Infinity);
  const centreX = rect.x + rect.w / 2;
  const centreY = rect.y + rect.h / 2;
  if (!Number.isFinite(scale)) return [[centreX, centreY]];
  const offsetX = centreX - (bw * scale) / 2;
  const offsetY = centreY - (bh * scale) / 2;
  const pts: Pt[] = line.map(([lng, lat]) => [
    offsetX + (lng - minLng) * kx * scale,
    offsetY + (maxLat - lat) * scale,
  ]);
  return simplify(pts, 0.6);
}

// ---------------------------------------------------------------------------
// Drawing helpers
// ---------------------------------------------------------------------------

interface Scene {
  ctx: Ctx;
  t: CardTokens;
  text: CardText;
  photoStyle: boolean;
  width: number;
  height: number;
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
  if (s.photoStyle) {
    // A soft shadow keeps white text legible over any part of a photo.
    ctx.shadowColor = withAlpha(s.t.scrim, 0.7);
    ctx.shadowBlur = Math.max(10, o.size * 0.16);
    ctx.shadowOffsetY = 2;
  }
  ctx.fillText(value, x, y);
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

function roundedRectPath(ctx: Ctx, x: number, y: number, w: number, h: number, r: number) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

const MARGIN = 90;

/** "offlead" wordmark and, on cards, the date. */
function drawHeader(s: Scene, baseline: number, withDate: boolean) {
  drawText(s, s.text.wordmark, MARGIN, baseline, { font: 'display', size: 64, weight: 900 });
  if (withDate) {
    drawText(s, s.text.date, s.width - MARGIN, baseline, {
      font: 'body',
      size: 40,
      weight: 600,
      align: 'right',
      alpha: 0.85,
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
    const gap = px * 0.6;
    return { text, gap, total: text + 2 * (2 * gap + px * 0.14) };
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
      s.ctx.globalAlpha = 0.7;
      s.ctx.beginPath();
      s.ctx.arc(cursor + w.gap + r, baseline - px * 0.3, r, 0, Math.PI * 2);
      s.ctx.fill();
      s.ctx.globalAlpha = 1;
      cursor += 2 * w.gap + 2 * r;
    }
  });
}

/** The route: white line on a primary-lip casing, round caps and joins, and a start dot. */
function drawRoute(s: Scene, line: Line, rect: Rect, widthScale = 1) {
  const lineWidth = 18 * widthScale;
  const casing = 11 * widthScale;
  const pts = fitLine(line, rect, lineWidth / 2 + casing + 4);
  const first = pts[0];
  if (!first) return;
  const { ctx } = s;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (pts.length > 1) {
    const path = () => {
      ctx.beginPath();
      ctx.moveTo(first[0], first[1]);
      for (let i = 1; i < pts.length; i++) ctx.lineTo((pts[i] as Pt)[0], (pts[i] as Pt)[1]);
    };
    path();
    ctx.strokeStyle = s.t.lip;
    ctx.lineWidth = lineWidth + casing * 2;
    ctx.stroke();
    path();
    ctx.strokeStyle = s.t.ink;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
  }
  // Start marker: DESIGN.md map style, a dot with a casing.
  const radius = lineWidth * 0.95;
  ctx.beginPath();
  ctx.arc(first[0], first[1], radius, 0, Math.PI * 2);
  ctx.fillStyle = s.t.ink;
  ctx.fill();
  ctx.lineWidth = casing * 0.8;
  ctx.strokeStyle = s.t.lip;
  ctx.stroke();
}

/** Placeholder for Teemo: a rounded rectangle labelled "Teemo". Never mascot art. */
function drawTeemoSlot(s: Scene, rect: Rect) {
  const { ctx } = s;
  const radius = Math.min(rect.w, rect.h) * 0.2;
  roundedRectPath(ctx, rect.x, rect.y, rect.w, rect.h, radius);
  ctx.fillStyle = s.photoStyle ? withAlpha(s.t.scrim, 0.55) : s.t.lip;
  ctx.fill();
  ctx.setLineDash([16, 14]);
  ctx.lineWidth = 4;
  ctx.strokeStyle = s.t.outline;
  ctx.stroke();
  ctx.setLineDash([]);
  drawText(s, s.text.teemo, rect.x + rect.w / 2, rect.y + rect.h / 2 + rect.h * 0.045, {
    font: 'body',
    size: Math.max(28, Math.min(72, rect.h * 0.11)),
    weight: 600,
    align: 'center',
    alpha: 0.8,
  });
}

// ---------------------------------------------------------------------------
// Layouts (1080x1920). Instagram covers about the top 250px and the bottom
// 340px with its own UI, so the content sits between them.
// ---------------------------------------------------------------------------

function layoutRoute(s: Scene, line: Line) {
  drawHeader(s, 300, true);
  drawRoute(s, line, { x: MARGIN, y: 380, w: 900, h: 800 });
  drawTime(s, MARGIN, 1420, 200, 610, 'left');
  drawTeemoSlot(s, { x: 790, y: 1250, w: 200, h: 200 });
  drawStatsLine(s, MARGIN, 1540, 48, 900, 'left');
}

function layoutStats(s: Scene, line: Line) {
  drawHeader(s, 300, true);
  // Route and Teemo up top; the heavy text sits low, where a photo's bottom gradient helps it.
  drawRoute(s, line, { x: MARGIN, y: 380, w: 620, h: 420 }, 0.8);
  drawTeemoSlot(s, { x: 790, y: 480, w: 200, h: 200 });
  drawTime(s, s.width / 2, 1130, 340, 900, 'center');
  const columns: Array<[StatText, number]> = [
    [s.text.distance, 240],
    [s.text.steps, 540],
    [s.text.green, 840],
  ];
  for (const [stat, cx] of columns) {
    let px = 92;
    const w = measure(s, stat.value, 'display', 900, px);
    if (w > 280) px = (px * 280) / w;
    drawText(s, stat.value, cx, 1360, { font: 'display', size: px, weight: 900, align: 'center' });
    drawText(s, stat.unit, cx, 1426, {
      font: 'body',
      size: 44,
      weight: 600,
      align: 'center',
      alpha: 0.9,
    });
  }
}

function layoutTeemo(s: Scene, line: Line) {
  drawHeader(s, 300, true);
  drawTeemoSlot(s, { x: 150, y: 390, w: 660, h: 660 });
  // The route sits in a round badge over the slot's lower-right corner.
  const { ctx } = s;
  ctx.beginPath();
  ctx.arc(810, 1010, 190, 0, Math.PI * 2);
  ctx.fillStyle = s.photoStyle ? withAlpha(s.t.scrim, 0.9) : s.t.lip;
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = s.t.outline;
  ctx.stroke();
  drawRoute(s, line, { x: 810 - 145, y: 1010 - 145, w: 290, h: 290 }, 0.55);
  drawTime(s, s.width / 2, 1380, 200, 900, 'center');
  drawStatsLine(s, s.width / 2, 1470, 48, 900, 'center');
}

function layoutSticker(s: Scene, line: Line) {
  drawHeader(s, 150, false);
  drawRoute(s, line, { x: MARGIN, y: 200, w: 900, h: 560 });
  drawTime(s, MARGIN, 990, 200, 610, 'left');
  drawTeemoSlot(s, { x: 790, y: 820, w: 200, h: 200 });
  drawStatsLine(s, MARGIN, 1110, 48, 900, 'left');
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

/** The photo, cropped to fill the whole card (object-fit: cover). */
function drawPhoto(s: Scene, photo: CardPhoto) {
  const { ctx, width, height } = s;
  const { w, h } = sourceSize(photo);
  const scale = Math.max(width / w, height / h);
  const sw = width / scale;
  const sh = height / scale;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(photo, (w - sw) / 2, (h - sh) / 2, sw, sh, 0, 0, width, height);
  // DESIGN.md section 8 bottom gradient: rgba(12,20,16,0) -> rgba(12,20,16,.7).
  const bottom = ctx.createLinearGradient(0, height * 0.3, 0, height);
  bottom.addColorStop(0, withAlpha(s.t.scrim, 0));
  bottom.addColorStop(1, withAlpha(s.t.scrim, 0.7));
  ctx.fillStyle = bottom;
  ctx.fillRect(0, height * 0.3, width, height * 0.7);
  // A softer scrim at the top keeps the wordmark and date legible on bright skies.
  const top = ctx.createLinearGradient(0, 0, 0, 440);
  top.addColorStop(0, withAlpha(s.t.scrim, 0.3));
  top.addColorStop(1, withAlpha(s.t.scrim, 0));
  ctx.fillStyle = top;
  ctx.fillRect(0, 0, width, 440);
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

/** Renders one 1080x1920 card. Waits for the fonts first. */
export async function renderCard(data: ShareCardData, opts: RenderOptions): Promise<CardCanvas> {
  const tokens = opts.tokens ?? readCardTokens();
  await loadCardFonts(tokens);
  const canvas = makeCanvas(CARD_WIDTH, CARD_HEIGHT, opts.canvas);
  const ctx = context(canvas);
  ctx.clearRect(0, 0, CARD_WIDTH, CARD_HEIGHT);
  const photoStyle = opts.style === 'photo' && !!opts.photo;
  const scene: Scene = {
    ctx,
    t: tokens,
    text: cardText(data, opts.units ?? 'km', opts.timeZone),
    photoStyle,
    width: CARD_WIDTH,
    height: CARD_HEIGHT,
  };
  if (photoStyle && opts.photo) {
    drawPhoto(scene, opts.photo);
  } else {
    ctx.fillStyle = tokens.bg;
    ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);
  }
  const layouts = { route: layoutRoute, stats: layoutStats, teemo: layoutTeemo };
  layouts[opts.layout](scene, data.line);
  return canvas;
}

/**
 * The Instagram sticker: a transparent PNG (rounded pine panel, transparent
 * corners) with the wordmark, route, stats and the small Teemo slot, which
 * people place over any photo in Instagram.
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
  const scene: Scene = {
    ctx,
    t: tokens,
    text: cardText(data, opts.units ?? 'km', opts.timeZone),
    photoStyle: false,
    width: STICKER_WIDTH,
    height: STICKER_HEIGHT,
  };
  roundedRectPath(ctx, 0, 0, STICKER_WIDTH, STICKER_HEIGHT, 110);
  ctx.fillStyle = tokens.bg;
  ctx.fill();
  layoutSticker(scene, data.line);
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
