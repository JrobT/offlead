// Bridge to the app's own file plugin
// (android/app/src/main/java/app/offlead/ShareFilesPlugin.java): it writes the
// card where the system share sheet can read it, and saves it to Pictures.
// Native only: on the web every call rejects as unimplemented.
import { registerPlugin } from '@capacitor/core';

/** Error codes the plugin rejects with (`error.code`). */
export type ShareFilesErrorCode = 'INVALID' | 'FAILED' | 'UNSUPPORTED';

export interface ShareFilesPlugin {
  /** Writes `cache/share/<name>` and returns its `file://` URI for `@capacitor/share`. */
  writeShareFile(options: { name: string; data: string }): Promise<{ uri: string }>;
  /** Adds the PNG to Pictures/Offlead (Android 10+; UNSUPPORTED before). */
  saveImage(options: { name: string; data: string }): Promise<{ uri: string }>;
}

export const ShareFiles = registerPlugin<ShareFilesPlugin>('ShareFiles');
