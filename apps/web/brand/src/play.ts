/**
 * Google Play call to action. One constant (config.ts) decides what every `[data-play]` button and
 * the QR code show: until PLAY_LIVE is true they are the "Coming soon" pill (never a dead link);
 * after it they become a real link (the official badge when PLAY_BADGE_SRC is set), and the QR
 * code appears.
 */
import { PLAY_BADGE_SRC, PLAY_LIVE, PLAY_URL } from './config';

export function initPlay(): void {
  if (!PLAY_LIVE) return;
  for (const slot of document.querySelectorAll<HTMLElement>('[data-play]')) {
    const link = document.createElement('a');
    link.href = PLAY_URL;
    link.rel = 'noopener';
    if (PLAY_BADGE_SRC) {
      link.className = 'play-badge';
      const img = document.createElement('img');
      img.src = PLAY_BADGE_SRC;
      img.alt = 'Get it on Google Play';
      img.height = 60;
      link.append(img);
    } else {
      link.className = 'btn btn-play';
      link.textContent = 'Get it on Google Play';
    }
    slot.replaceWith(link);
  }
  for (const qr of document.querySelectorAll<HTMLElement>('[data-qr]')) {
    qr.hidden = false;
  }
}
