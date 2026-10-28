// Builds what share delivery (T18) hands to the platform: the full 1080 x 1920
// card as a PNG. Lazy, like the renderer it uses.
import type { ShareImage } from '../../lib/platform/types';
import { canvasToBlob, type CardCanvas } from './renderCard';

export interface ShareImageOptions {
  /** The rendered card (the composer's preview canvas). */
  card: CardCanvas;
  fileName: string;
}

export async function buildShareImage(opts: ShareImageOptions): Promise<ShareImage> {
  return { png: await canvasToBlob(opts.card), fileName: opts.fileName };
}
