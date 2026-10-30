// Hands a loop link to the person: the system share sheet (Web Share in a browser, the Android
// sheet in the app), otherwise the clipboard. The link is only ever given to the sheet or the
// clipboard the person chose; it goes nowhere else (no counter, no log).
import { Capacitor } from '@capacitor/core';
import { SITE_URL } from '../../../site.config';

export type SendResult = 'shared' | 'copied' | 'cancelled' | 'failed';

export interface SendContent {
  url: string;
  title: string;
  text: string;
}

export interface SendDeps {
  navigator?: {
    share?: (data: ShareData) => Promise<void>;
    clipboard?: { writeText?: (text: string) => Promise<void> };
  };
  /** The Android sheet (`@capacitor/share`); present only in the app. */
  nativeShare?: ((content: SendContent) => Promise<void>) | null;
}

const isCancel = (error: unknown): boolean =>
  error instanceof Error && (error.name === 'AbortError' || /cancel/i.test(error.message));

const isAndroidApp = (): boolean =>
  Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';

async function androidShare({ url, title, text }: SendContent): Promise<void> {
  const { Share } = await import('@capacitor/share');
  await Share.share({ title, text, url, dialogTitle: title });
}

/**
 * Where links point: this site when it runs in a browser (so a link from a preview or a test
 * server opens there), the public address when it runs in the Android app (whose own address
 * is not a web page).
 */
export function linkOrigin(): string {
  return isAndroidApp() || typeof location === 'undefined' ? SITE_URL : location.origin;
}

/** Shares the link, or copies it when there is no share sheet. Never throws. */
export async function sendLoopLink(content: SendContent, deps: SendDeps = {}): Promise<SendResult> {
  const nav = deps.navigator ?? (typeof navigator === 'undefined' ? undefined : navigator);
  const native =
    deps.nativeShare === undefined ? (isAndroidApp() ? androidShare : null) : deps.nativeShare;
  if (native) {
    try {
      await native(content);
      return 'shared';
    } catch (error) {
      if (isCancel(error)) return 'cancelled';
      // A sheet that failed to open: the clipboard below still gets the link out.
    }
  } else if (typeof nav?.share === 'function') {
    try {
      await nav.share({ title: content.title, text: content.text, url: content.url });
      return 'shared';
    } catch (error) {
      if (isCancel(error)) return 'cancelled';
      // NotAllowedError (the tap's activation ran out) or no share target: copy it instead.
    }
  }
  try {
    if (typeof nav?.clipboard?.writeText !== 'function') return 'failed';
    await nav.clipboard.writeText(content.url);
    return 'copied';
  } catch {
    return 'failed';
  }
}
