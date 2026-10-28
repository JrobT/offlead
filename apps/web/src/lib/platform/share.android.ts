// Android share delivery (T18): Instagram Stories through the app's own
// InstagramStories plugin, the system share sheet through `@capacitor/share`,
// and "Save image" to Pictures/Offlead.
//
// Fallbacks, in order:
// - Stories without a Meta App ID in the build, without Instagram, or when
//   Instagram refuses the intent: the system share sheet with the card PNG.
// - Save image before Android 10 (no MediaStore without a storage permission,
//   which the app does not ask for): the system share sheet.
import { InstagramStories, type InstagramStoriesPlugin } from './instagramStories';
import { DEFAULT_SHARE_FILE_NAME } from './share.web';
import type { ShareImage, ShareProvider } from './types';

/** `@capacitor/share`'s `share`, as far as this module uses it. */
export type SystemShare = (options: {
  title?: string;
  dialogTitle?: string;
  files: string[];
}) => Promise<unknown>;

export interface AndroidShareDeps {
  plugin?: InstagramStoriesPlugin;
  systemShare?: () => Promise<SystemShare>;
}

const loadSystemShare = async (): Promise<SystemShare> => {
  const { Share } = await import('@capacitor/share');
  return (options) => Share.share(options);
};

/** `@capacitor/share` rejects with "Share canceled" when the sheet is closed. */
export const isSystemShareCancel = (error: unknown): boolean =>
  error instanceof Error && /cancel/i.test(error.message);

const errorCode = (error: unknown): string | undefined =>
  typeof error === 'object' && error !== null && 'code' in error
    ? String((error as { code: unknown }).code)
    : undefined;

/** Base64 (no `data:` prefix) of a blob, for the Capacitor bridge. */
export async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

/** The plugin only takes plain `[A-Za-z0-9._-]` names. */
const safeName = (name: string | undefined): string => {
  const cleaned = (name ?? '').replace(/[^A-Za-z0-9._-]/g, '-').replace(/^[^A-Za-z0-9]+/, '');
  return cleaned.length > 0 && cleaned.length <= 120 ? cleaned : DEFAULT_SHARE_FILE_NAME;
};

export function createAndroidShare(deps: AndroidShareDeps = {}): ShareProvider {
  const plugin = deps.plugin ?? InstagramStories;
  const systemShare = deps.systemShare ?? loadSystemShare;

  const canShareToStories = async (): Promise<boolean> => {
    try {
      const status = await plugin.status();
      return status.instagram && status.appIdConfigured;
    } catch {
      return false;
    }
  };

  const shareSheet = async (image: ShareImage, title: string): Promise<void> => {
    const { uri } = await plugin.writeShareFile({
      name: safeName(image.fileName),
      data: await blobToBase64(image.png),
    });
    const share = await systemShare();
    try {
      await share({ files: [uri], ...(title ? { title, dialogTitle: title } : {}) });
    } catch (error) {
      if (!isSystemShareCancel(error)) throw error;
    }
  };

  const shareToStories = async (image: ShareImage): Promise<void> => {
    if (!(await canShareToStories())) return shareSheet(image, '');
    try {
      // Sticker over the photo or the colours; without a sticker the whole
      // card becomes the background.
      const background = image.backgroundPhoto ?? (image.sticker ? undefined : image.png);
      await plugin.shareToStory({
        ...(image.sticker ? { sticker: await blobToBase64(image.sticker) } : {}),
        ...(background
          ? {
              background: await blobToBase64(background),
              backgroundType: background.type === 'image/jpeg' ? 'image/jpeg' : 'image/png',
            }
          : {}),
        ...(image.backgroundTopColor ? { topColor: image.backgroundTopColor } : {}),
        ...(image.backgroundBottomColor ? { bottomColor: image.backgroundBottomColor } : {}),
      });
    } catch (error) {
      // INVALID is our own bug, so it surfaces; anything else (no App ID, no
      // Instagram after all, Instagram refusing) gets the system sheet.
      if (errorCode(error) === 'INVALID') throw error;
      await shareSheet(image, '');
    }
  };

  const saveImage = async (image: ShareImage, fileName: string): Promise<void> => {
    try {
      await plugin.saveImage({ name: safeName(fileName), data: await blobToBase64(image.png) });
    } catch (error) {
      if (errorCode(error) !== 'UNSUPPORTED') throw error;
      await shareSheet({ ...image, fileName }, '');
    }
  };

  return { canShareToStories, shareToStories, shareSheet, saveImage };
}

export const androidShare = createAndroidShare();
