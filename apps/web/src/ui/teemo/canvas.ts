// Teemo on a Canvas 2D context, for the share card and the Instagram sticker
// (T25). Draws the same path data as the SVG component (ui/teemo/art.ts) with
// Path2D: no images, no network, no DOM, so it works on an OffscreenCanvas.
import {
  isGroup,
  SILHOUETTE_ROLES,
  TEEMO_ART,
  TEEMO_BOX,
  TEEMO_ROLES,
  type Group,
  type Part,
  type TeemoPose,
  type TeemoRole,
} from './art';

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** Teemo's colours, plus the sticker outline. */
export type TeemoPalette = Record<TeemoRole | 'outline', string>;

/**
 * Reads the `--ol-teemo-*` tokens (and `--ol-share-outline` for the sticker
 * line) from styles/tokens.css. Missing tokens come back empty, which a
 * canvas ignores, so this never throws.
 */
export function readTeemoPalette(el: Element = document.documentElement): TeemoPalette {
  const cs = getComputedStyle(el);
  const get = (name: string) => cs.getPropertyValue(name).trim();
  const palette = { outline: get('--ol-share-outline') } as TeemoPalette;
  for (const r of TEEMO_ROLES) palette[r] = get(`--ol-teemo-${r}`);
  return palette;
}

export interface TeemoBox {
  /** Top-left corner and side of the square Teemo is drawn in, in canvas pixels. */
  x: number;
  y: number;
  size: number;
}

export interface DrawTeemoOptions {
  /** Width of the sticker outline in canvas pixels; 0 for none. */
  outline?: number;
  /** Draw the pill-shaped ground shadow (default true). */
  shadow?: boolean;
}

function walk(
  ctx: Ctx,
  g: Group,
  visit: (p: Part, path: Path2D) => void,
  cache: Map<string, Path2D>,
) {
  ctx.save();
  const p = g.place;
  if (p) {
    if (p.x || p.y) ctx.translate(p.x ?? 0, p.y ?? 0);
    if (p.rotate) ctx.rotate((p.rotate * Math.PI) / 180);
    if (p.scale && p.scale !== 1) ctx.scale(p.scale, p.scale);
  }
  for (const c of g.children) {
    if (isGroup(c)) {
      walk(ctx, c, visit, cache);
      continue;
    }
    let path = cache.get(c.d);
    if (!path) {
      path = new Path2D(c.d);
      cache.set(c.d, path);
    }
    visit(c, path);
  }
  ctx.restore();
}

/** Draws one pose, still (the first frame of its animation), into `box`. */
export function drawTeemo(
  ctx: Ctx,
  pose: TeemoPose,
  box: TeemoBox,
  palette: TeemoPalette,
  opts: DrawTeemoOptions = {},
): void {
  if (typeof Path2D === 'undefined') return;
  const art = TEEMO_ART[pose];
  const k = box.size / TEEMO_BOX;
  const cache = new Map<string, Path2D>();
  ctx.save();
  ctx.translate(box.x, box.y);
  ctx.scale(k, k);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (opts.shadow !== false) {
    ctx.fillStyle = palette.shadow;
    ctx.fill(new Path2D(art.shadow.d));
  }

  const outline = opts.outline ?? 0;
  if (outline > 0) {
    ctx.fillStyle = palette.outline;
    ctx.strokeStyle = palette.outline;
    ctx.lineWidth = (2 * outline) / k;
    walk(
      ctx,
      art.root,
      (part, path) => {
        if (!part.fill || !SILHOUETTE_ROLES.has(part.fill)) return;
        ctx.stroke(path);
        ctx.fill(path);
      },
      cache,
    );
  }

  walk(
    ctx,
    art.root,
    (part, path) => {
      if (part.stroke) {
        ctx.strokeStyle = palette[part.stroke];
        ctx.lineWidth = part.width ?? 1.5;
        ctx.stroke(path);
      } else {
        ctx.fillStyle = palette[part.fill ?? 'fur'];
        ctx.fill(path);
      }
    },
    cache,
  );
  ctx.restore();
}
