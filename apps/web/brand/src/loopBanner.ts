/**
 * Brand page loop banner. When the page is opened with a hash starting
 * `#/loop=` and the visitor is not in the app (the website never is), show
 * a banner at the top of the page: heading 'Someone sent you a loop', text
 * 'Open it in the Offlead app. The loop is in the link, and it is never
 * sent to our server.', and the Play button (reuse the PLAY_URL/PLAY_LIVE
 * pill logic from brand/src/play.ts and config.ts; while PLAY_LIVE is false
 * show the 'Coming soon to Google Play' pill).
 */
/** What starts a loop link's fragment (the app's sharedLoopBoot.ts uses the same). */
const LOOP_FRAGMENT_PREFIX = '#/loop=';
import { PLAY_LIVE, PLAY_URL } from './config';
import { initPlay } from './play';

const BANNER_ID = 'loop-banner';
const PLAY_BTN_ID = 'loop-banner-play';

/** Show the banner when the hash is a loop link, hide it otherwise. */
export function initLoopBanner(): void {
  const hash = typeof window === 'undefined' ? '' : window.location.hash;
  const banner = document.getElementById(BANNER_ID);
  if (!banner) return;
  if (!hash.startsWith(LOOP_FRAGMENT_PREFIX)) {
    banner.hidden = true;
    return;
  }
  banner.hidden = false;

  // Wire the Play button (or "Coming soon" pill).
  const btn = document.getElementById(PLAY_BTN_ID);
  if (!btn) return;
  if (PLAY_LIVE) {
    const link = document.createElement('a');
    link.id = PLAY_BTN_ID;
    link.className = 'play-btn';
    link.href = PLAY_URL;
    link.rel = 'noopener';
    link.textContent = 'Get it on Google Play';
    btn.replaceWith(link);
  } else {
    // Reuse the existing pill text from initPlay for consistency.
    initPlay();
  }
}
