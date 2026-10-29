// Android share delivery (T18): the system share sheet through
// `@capacitor/share` (Instagram, WhatsApp and the rest all appear in it), and
// "Save image" to Pictures/Offlead. The app's own ShareFiles plugin only
// writes the file the sheet reads, into `cache/share/` (the one folder the
// FileProvider serves, and the one "Delete all data" empties). The GPX export
// goes the same way (`shareFile`).
//
// Fallback: Save image before Android 10 (no MediaStore without a storage
// permission, which the app does not ask for) opens the system share sheet.
import { ShareFiles, type ShareFilesPlugin } from './shareFiles';
import { DEFAULT_SHARE_FILE_NAME } from './share.web';
import type { ShareFile, ShareImage, ShareProvider } from './types';

/** `@capacitor/share`'s `share`, as far as this module uses it. */
export type SystemShare = (options: {
  title?: string;
  dialogTitle?: string;
  files: string[];
}) => Promise<unknown>;

export interface AndroidShareDeps {
  plugin?: ShareFilesPlugin;
  systemShare?: () => Promise<SystemShare>;
  /** Bytes per bridge call (tests make it small). */
  chunkBytes?: number;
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

/**
 * Bytes sent across the bridge in one call. A GPX of every walk can be tens of MB, and the
 * plugin refuses one call that large (and base64 of it would be a heavy string); the file is
 * written in pieces instead, each piece encoded on its own.
 */
export const WRITE_CHUNK_BYTES = 3 * 1024 * 1024;

/** The plugin only takes plain `[A-Za-z0-9._-]` names. */
const safeName = (name: string | undefined): string => {
  const cleaned = (name ?? '').replace(/[^A-Za-z0-9._-]/g, '-').replace(/^[^A-Za-z0-9]+/, '');
  return cleaned.length > 0 && cleaned.length <= 120 ? cleaned : DEFAULT_SHARE_FILE_NAME;
};

export function createAndroidShare(deps: AndroidShareDeps = {}): ShareProvider {
  const plugin = deps.plugin ?? ShareFiles;
  const systemShare = deps.systemShare ?? loadSystemShare;
  const chunkBytes = deps.chunkBytes ?? WRITE_CHUNK_BYTES;

  /** Writes the blob to `cache/share/<name>`, replacing the last shared file; returns its URI. */
  const writeShared = async (blob: Blob, name: string): Promise<string> => {
    let uri = '';
    let offset = 0;
    do {
      const data = await blobToBase64(blob.slice(offset, offset + chunkBytes));
      // The first piece starts the file (and clears the last share); the rest are added to it.
      ({ uri } = await plugin.writeShareFile(
        offset === 0 ? { name, data } : { name, data, append: true },
      ));
      offset += chunkBytes;
    } while (offset < blob.size);
    return uri;
  };

  const openSheet = async (uri: string, title: string): Promise<void> => {
    const share = await systemShare();
    try {
      await share({ files: [uri], ...(title ? { title, dialogTitle: title } : {}) });
    } catch (error) {
      if (!isSystemShareCancel(error)) throw error;
    }
  };

  const shareSheet = async (image: ShareImage, title: string): Promise<void> => {
    await openSheet(await writeShared(image.png, safeName(image.fileName)), title);
  };

  const shareFile = async (file: ShareFile, title: string): Promise<void> => {
    await openSheet(await writeShared(file.blob, safeName(file.fileName)), title);
  };

  const saveImage = async (image: ShareImage, fileName: string): Promise<void> => {
    try {
      await plugin.saveImage({ name: safeName(fileName), data: await blobToBase64(image.png) });
    } catch (error) {
      if (errorCode(error) !== 'UNSUPPORTED') throw error;
      await shareSheet({ ...image, fileName }, '');
    }
  };

  return { shareSheet, saveImage, shareFile };
}

export const androidShare = createAndroidShare();
