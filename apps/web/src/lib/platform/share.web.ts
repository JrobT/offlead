// Web share delivery (T18): the Web Share API with files where the browser
// has it (Android Chrome opens the system sheet, Instagram included),
// otherwise a download. There is no Stories intent on the web, so "Share to
// Stories" is the share sheet with the full card.
import { downloadBlob } from '../../features/share/downloadBlob';
import type { ShareImage, ShareProvider } from './types';

export const DEFAULT_SHARE_FILE_NAME = 'offlead-walk.png';

/** The bits of `navigator` the web provider uses (injectable for tests). */
export interface WebShareNavigator {
  share?: (data: ShareData) => Promise<void>;
  canShare?: (data: ShareData) => boolean;
}

export interface WebShareDeps {
  navigator?: WebShareNavigator;
  download?: (blob: Blob, fileName: string) => void;
}

/** The user closed the share sheet: not an error, nothing to report. */
export const isShareCancel = (error: unknown): boolean =>
  error instanceof Error && error.name === 'AbortError';

export function createWebShare(deps: WebShareDeps = {}): ShareProvider {
  const nav = (): WebShareNavigator | undefined =>
    deps.navigator ?? (typeof navigator === 'undefined' ? undefined : navigator);
  const download = deps.download ?? downloadBlob;

  const shareSheet = async (image: ShareImage, title: string): Promise<void> => {
    const name = image.fileName ?? DEFAULT_SHARE_FILE_NAME;
    const n = nav();
    const file = new File([image.png], name, { type: 'image/png' });
    const data: ShareData = { files: [file], title };
    if (typeof n?.share === 'function' && typeof n.canShare === 'function' && n.canShare(data)) {
      try {
        await n.share(data);
        return;
      } catch (error) {
        if (isShareCancel(error)) return;
        // NotAllowedError (the tap's activation ran out) or a sheet that
        // failed to open: the download still gets the image to the user.
      }
    }
    download(image.png, name);
  };

  return {
    canShareToStories: () => Promise.resolve(false),
    shareToStories: (image) => shareSheet(image, ''),
    shareSheet,
    saveImage: (image, fileName) => {
      download(image.png, fileName);
      return Promise.resolve();
    },
  };
}

export const webShare = createWebShare();
