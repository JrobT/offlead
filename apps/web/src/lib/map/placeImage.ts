// The "My places" pin image (DESIGN.md §7): a 32 px `primary` disc with a 2 px `bg` ring and an
// 18 px Phosphor MapPin in `on-primary`. It is deliberately not like the dog pins (a `bg` disc
// with a `text` glyph): those come from the shared dog data, this one is the walker's own, so it
// takes the app's one action colour. Drawn on a canvas at twice the size, and again whenever the
// theme changes, because the colours come from the tokens.
//
// The glyph is the `regular` weight path of Phosphor's MapPin (MIT, `@phosphor-icons/react`,
// 256 × 256 viewBox); placeImage.test.ts checks it against the installed package.

export const PLACE_PIN_SIZE = 32;
export const PLACE_PIN_RING = 2;
export const PLACE_PIN_GLYPH = 18;
/** Bitmaps are drawn at this multiple of their CSS size. */
export const PLACE_PIN_PIXEL_RATIO = 2;
export const PLACE_IMAGE_ID = 'offlead-place';

export const PLACE_GLYPH_PATH =
  'M128,64a40,40,0,1,0,40,40A40,40,0,0,0,128,64Zm0,64a24,24,0,1,1,24-24A24,24,0,0,1,128,128Zm0-112a88.1,88.1,0,0,0-88,88c0,31.4,14.51,64.68,42,96.25a254.19,254.19,0,0,0,41.45,38.3,8,8,0,0,0,9.18,0A254.19,254.19,0,0,0,174,200.25c27.45-31.57,42-64.85,42-96.25A88.1,88.1,0,0,0,128,16Zm0,206c-16.53-13-72-60.75-72-118a72,72,0,0,1,144,0C200,161.23,144.53,209,128,222Z';

/** The colours of a place pin. */
export interface PlaceTokens {
  /** The disc (`primary`). */
  fill: string;
  /** The ring (`bg`). */
  ring: string;
  /** The glyph (`on-primary`). */
  glyph: string;
}

const NAMES: Record<keyof PlaceTokens, string> = {
  fill: '--ol-primary',
  ring: '--ol-bg',
  glyph: '--ol-on-primary',
};

export function readPlaceTokens(root: Element = document.documentElement): PlaceTokens {
  const style = getComputedStyle(root);
  const read = (name: string) => {
    const value = style.getPropertyValue(name).trim();
    if (!value) throw new Error(`Design token ${name} is not defined (is tokens.css loaded?)`);
    return value;
  };
  return { fill: read(NAMES.fill), ring: read(NAMES.ring), glyph: read(NAMES.glyph) };
}

/** The bitmap of the place pin, in a fresh canvas (CSS size PLACE_PIN_SIZE at the pixel ratio). */
export function drawPlacePin(tokens: PlaceTokens): ImageData | null {
  const px = PLACE_PIN_SIZE * PLACE_PIN_PIXEL_RATIO;
  const canvas = document.createElement('canvas');
  canvas.width = px;
  canvas.height = px;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.scale(PLACE_PIN_PIXEL_RATIO, PLACE_PIN_PIXEL_RATIO);
  const c = PLACE_PIN_SIZE / 2;
  ctx.beginPath();
  ctx.arc(c, c, c, 0, Math.PI * 2);
  ctx.fillStyle = tokens.ring;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(c, c, c - PLACE_PIN_RING, 0, Math.PI * 2);
  ctx.fillStyle = tokens.fill;
  ctx.fill();
  ctx.save();
  ctx.translate(c - PLACE_PIN_GLYPH / 2, c - PLACE_PIN_GLYPH / 2);
  ctx.scale(PLACE_PIN_GLYPH / 256, PLACE_PIN_GLYPH / 256);
  ctx.fillStyle = tokens.glyph;
  ctx.fill(new Path2D(PLACE_GLYPH_PATH));
  ctx.restore();
  return ctx.getImageData(0, 0, px, px);
}
