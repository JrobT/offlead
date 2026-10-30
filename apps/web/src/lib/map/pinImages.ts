// The dog pin images (DESIGN.md §7): a 28 px `bg` circle with a 1.5 px
// `border-strong` ring and a 16 px Phosphor glyph in `text`. Drawn on a canvas
// (MapLibre symbols need bitmaps) at twice the size for sharp edges, and drawn
// again whenever the theme changes, because the colours come from the tokens.
//
// The glyphs are the `regular` weight paths of Phosphor's Drop, Trash,
// PawPrint, BeerStein, Stethoscope, Coffee and Bag (MIT, `@phosphor-icons/react`,
// 256 × 256 viewBox);
// pinImages.test.ts checks them against the installed package, so a Phosphor
// update can't leave them behind.
import type { DogPinType } from '@offlead/core';
import type { PinTokens } from './tokens';

export const PIN_SIZE = 28;
export const PIN_RING = 1.5;
export const PIN_GLYPH = 16;
/** Bitmaps are drawn at this multiple of their CSS size. */
export const PIN_PIXEL_RATIO = 2;

export type ShownPinType = DogPinType;

/**
 * Dog pin type to Phosphor icon: water Drop, dog bin Trash, dog park PawPrint, dog pub BeerStein,
 * vet Stethoscope, dog-friendly cafe or restaurant Coffee, bag dispenser Bag.
 */
export const PIN_GLYPHS: Record<ShownPinType, { icon: string; path: string }> = {
  water: {
    icon: 'Drop',
    path: 'M174,47.75a254.19,254.19,0,0,0-41.45-38.3,8,8,0,0,0-9.18,0A254.19,254.19,0,0,0,82,47.75C54.51,79.32,40,112.6,40,144a88,88,0,0,0,176,0C216,112.6,201.49,79.32,174,47.75ZM128,216a72.08,72.08,0,0,1-72-72c0-57.23,55.47-105,72-118,16.53,13,72,60.75,72,118A72.08,72.08,0,0,1,128,216Zm55.89-62.66a57.6,57.6,0,0,1-46.56,46.55A8.75,8.75,0,0,1,136,200a8,8,0,0,1-1.32-15.89c16.57-2.79,30.63-16.85,33.44-33.45a8,8,0,0,1,15.78,2.68Z',
  },
  dog_bin: {
    icon: 'Trash',
    path: 'M216,48H176V40a24,24,0,0,0-24-24H104A24,24,0,0,0,80,40v8H40a8,8,0,0,0,0,16h8V208a16,16,0,0,0,16,16H192a16,16,0,0,0,16-16V64h8a8,8,0,0,0,0-16ZM96,40a8,8,0,0,1,8-8h48a8,8,0,0,1,8,8v8H96Zm96,168H64V64H192ZM112,104v64a8,8,0,0,1-16,0V104a8,8,0,0,1,16,0Zm48,0v64a8,8,0,0,1-16,0V104a8,8,0,0,1,16,0Z',
  },
  dog_park: {
    icon: 'PawPrint',
    path: 'M212,80a28,28,0,1,0,28,28A28,28,0,0,0,212,80Zm0,40a12,12,0,1,1,12-12A12,12,0,0,1,212,120ZM72,108a28,28,0,1,0-28,28A28,28,0,0,0,72,108ZM44,120a12,12,0,1,1,12-12A12,12,0,0,1,44,120ZM92,88A28,28,0,1,0,64,60,28,28,0,0,0,92,88Zm0-40A12,12,0,1,1,80,60,12,12,0,0,1,92,48Zm72,40a28,28,0,1,0-28-28A28,28,0,0,0,164,88Zm0-40a12,12,0,1,1-12,12A12,12,0,0,1,164,48Zm23.12,100.86a35.3,35.3,0,0,1-16.87-21.14,44,44,0,0,0-84.5,0A35.25,35.25,0,0,1,69,148.82,40,40,0,0,0,88,224a39.48,39.48,0,0,0,15.52-3.13,64.09,64.09,0,0,1,48.87,0,40,40,0,0,0,34.73-72ZM168,208a24,24,0,0,1-9.45-1.93,80.14,80.14,0,0,0-61.19,0,24,24,0,0,1-20.71-43.26,51.22,51.22,0,0,0,24.46-30.67,28,28,0,0,1,53.78,0,51.27,51.27,0,0,0,24.53,30.71A24,24,0,0,1,168,208Z',
  },
  dog_pub: {
    icon: 'BeerStein',
    path: 'M104,104v80a8,8,0,0,1-16,0V104a8,8,0,0,1,16,0Zm40-8a8,8,0,0,0-8,8v80a8,8,0,0,0,16,0V104A8,8,0,0,0,144,96Zm96,16v64a24,24,0,0,1-24,24H200v8a16,16,0,0,1-16,16H56a16,16,0,0,1-16-16V72c0-30.88,28.71-56,64-56,16.77,0,32.91,5.8,44.82,16H160a40,40,0,0,1,40,40V88h16A24,24,0,0,1,240,112ZM57,64H182.62A24,24,0,0,0,160,48H145.74a8,8,0,0,1-5.53-2.22C131.06,37,117.87,32,104,32,80.82,32,61.43,45.76,57,64ZM184,208V80H56V208H184Zm40-96a8,8,0,0,0-8-8H200v80h16a8,8,0,0,0,8-8Z',
  },
  vet: {
    icon: 'Stethoscope',
    path: 'M220,160a12,12,0,1,1-12-12A12,12,0,0,1,220,160Zm-4.55,39.29A48.08,48.08,0,0,1,168,240H144a48.05,48.05,0,0,1-48-48V151.49A64,64,0,0,1,40,88V40a8,8,0,0,1,8-8H72a8,8,0,0,1,0,16H56V88a48,48,0,0,0,48.64,48c26.11-.34,47.36-22.25,47.36-48.83V48H136a8,8,0,0,1,0-16h24a8,8,0,0,1,8,8V87.17c0,32.84-24.53,60.29-56,64.31V192a32,32,0,0,0,32,32h24a32.06,32.06,0,0,0,31.22-25,40,40,0,1,1,16.23.27ZM232,160a24,24,0,1,0-24,24A24,24,0,0,0,232,160Z',
  },
  dog_cafe: {
    icon: 'Coffee',
    path: 'M80,56V24a8,8,0,0,1,16,0V56a8,8,0,0,1-16,0Zm40,8a8,8,0,0,0,8-8V24a8,8,0,0,0-16,0V56A8,8,0,0,0,120,64Zm32,0a8,8,0,0,0,8-8V24a8,8,0,0,0-16,0V56A8,8,0,0,0,152,64Zm96,56v8a40,40,0,0,1-37.51,39.91,96.59,96.59,0,0,1-27,40.09H208a8,8,0,0,1,0,16H32a8,8,0,0,1,0-16H56.54A96.3,96.3,0,0,1,24,136V88a8,8,0,0,1,8-8H208A40,40,0,0,1,248,120ZM200,96H40v40a80.27,80.27,0,0,0,45.12,72h69.76A80.27,80.27,0,0,0,200,136Zm32,24a24,24,0,0,0-16-22.62V136a95.78,95.78,0,0,1-1.2,15A24,24,0,0,0,232,128Z',
  },
  bag_dispenser: {
    icon: 'Bag',
    path: 'M216,64H176a48,48,0,0,0-96,0H40A16,16,0,0,0,24,80V200a16,16,0,0,0,16,16H216a16,16,0,0,0,16-16V80A16,16,0,0,0,216,64ZM128,32a32,32,0,0,1,32,32H96A32,32,0,0,1,128,32Zm88,168H40V80H80V96a8,8,0,0,0,16,0V80h64V96a8,8,0,0,0,16,0V80h40Z',
  },
};

export const SHOWN_PIN_TYPES = Object.keys(PIN_GLYPHS) as ShownPinType[];

/** The image id a pin type is registered under. */
export const pinImageId = (type: ShownPinType): string => `offlead-pin-${type}`;

/** The bitmap of one pin, in a fresh canvas (CSS size PIN_SIZE × PIN_SIZE at PIN_PIXEL_RATIO). */
export function drawPin(type: ShownPinType, tokens: PinTokens): ImageData | null {
  const px = PIN_SIZE * PIN_PIXEL_RATIO;
  const canvas = document.createElement('canvas');
  canvas.width = px;
  canvas.height = px;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.scale(PIN_PIXEL_RATIO, PIN_PIXEL_RATIO);
  const c = PIN_SIZE / 2;
  // The ring sits inside the 28 px: the stroke is centred on the circle's edge.
  ctx.beginPath();
  ctx.arc(c, c, c - PIN_RING / 2, 0, Math.PI * 2);
  ctx.fillStyle = tokens.bg;
  ctx.fill();
  ctx.lineWidth = PIN_RING;
  ctx.strokeStyle = tokens.ring;
  ctx.stroke();
  ctx.save();
  ctx.translate(c - PIN_GLYPH / 2, c - PIN_GLYPH / 2);
  ctx.scale(PIN_GLYPH / 256, PIN_GLYPH / 256);
  ctx.fillStyle = tokens.glyph;
  ctx.fill(new Path2D(PIN_GLYPHS[type].path));
  ctx.restore();
  return ctx.getImageData(0, 0, px, px);
}
