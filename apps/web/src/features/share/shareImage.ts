// Builds what share delivery (T18) hands to the platform: the card PNG and,
// for Instagram Stories, the transparent sticker, the background colours and
// the user's photo as a background. Lazy, like the renderer it uses.
import type { ShareImage } from '../../lib/platform/types';
import {
  CARD_HEIGHT,
  CARD_WIDTH,
  canvasToBlob,
  readCardTokens,
  renderSticker,
  type CardCanvas,
} from './renderCard';
import type { ShareCardData, Units } from './shareTypes';

export interface ShareImageOptions {
  /** The rendered card (the composer's preview canvas). */
  card: CardCanvas;
  data: ShareCardData;
  fileName: string;
  /** Also render the Stories assets (the sticker, colours, photo). */
  stories: boolean;
  /** The photo of a photo-style card: the Stories background under the sticker. */
  photo?: ImageBitmap | null;
  units?: Units;
  timeZone?: string;
  privacyTrimMeters?: number;
}

/**
 * The user's photo, cover-cropped to 1080 x 1920 and re-encoded as JPEG. The
 * re-encode matters: it drops the original file's EXIF, GPS position included.
 */
export async function photoBackground(photo: ImageBitmap): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = CARD_WIDTH;
  canvas.height = CARD_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D is not available');
  const { width: w, height: h } = photo;
  const scale = Math.max(CARD_WIDTH / w, CARD_HEIGHT / h);
  const sw = CARD_WIDTH / scale;
  const sh = CARD_HEIGHT / scale;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(photo, (w - sw) / 2, (h - sh) / 2, sw, sh, 0, 0, CARD_WIDTH, CARD_HEIGHT);
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('Could not encode the photo'))),
      'image/jpeg',
      0.9,
    );
  });
}

export async function buildShareImage(opts: ShareImageOptions): Promise<ShareImage> {
  const png = await canvasToBlob(opts.card);
  if (!opts.stories) return { png, fileName: opts.fileName };
  const common = {
    units: opts.units,
    timeZone: opts.timeZone,
    privacyTrimMeters: opts.privacyTrimMeters,
  };
  const tokens = readCardTokens();
  const [sticker, backgroundPhoto] = await Promise.all([
    renderSticker(opts.data, { ...common, tokens }).then(canvasToBlob),
    opts.photo ? photoBackground(opts.photo) : undefined,
  ]);
  return {
    png,
    fileName: opts.fileName,
    sticker,
    // The graphic card's own colours: pine fading to its darker lip.
    backgroundTopColor: tokens.bg,
    backgroundBottomColor: tokens.lip,
    ...(backgroundPhoto ? { backgroundPhoto } : {}),
  };
}
