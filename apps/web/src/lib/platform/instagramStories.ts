// Bridge to the app's own share plugin
// (android/app/src/main/java/app/offlead/InstagramStoriesPlugin.java).
// Native only: on the web every call rejects as unimplemented.
import { registerPlugin } from '@capacitor/core';

export interface InstagramStoriesStatus {
  /** Instagram is installed and takes `com.instagram.share.ADD_TO_STORY`. */
  instagram: boolean;
  /** The build has a Meta App ID (BuildConfig.META_APP_ID; see app/build.gradle). */
  appIdConfigured: boolean;
}

/** Error codes the plugin rejects with (`error.code`). */
export type InstagramStoriesErrorCode =
  'NO_APP_ID' | 'NO_INSTAGRAM' | 'INVALID' | 'FAILED' | 'UNSUPPORTED';

export interface InstagramStoriesPlugin {
  status(): Promise<InstagramStoriesStatus>;
  /** Opens Instagram's story editor; resolves when the user comes back. Images are base64. */
  shareToStory(options: {
    sticker?: string;
    background?: string;
    backgroundType?: 'image/png' | 'image/jpeg';
    topColor?: string;
    bottomColor?: string;
  }): Promise<{ completed: boolean }>;
  /** Writes `cache/share/<name>` and returns its `file://` URI for `@capacitor/share`. */
  writeShareFile(options: { name: string; data: string }): Promise<{ uri: string }>;
  /** Adds the PNG to Pictures/Offlead (Android 10+; UNSUPPORTED before). */
  saveImage(options: { name: string; data: string }): Promise<{ uri: string }>;
}

export const InstagramStories = registerPlugin<InstagramStoriesPlugin>('InstagramStories');
