/**
 * Google Play call to action. One constant (config.ts) decides what the three
 * buttons and the QR code show: until PLAY_LIVE is true they are a "Coming
 * soon" pill (never a dead link); after it they become a real link (the official
 * badge when PLAY_BADGE_SRC is set), and the QR code appears.
 */
import { PLAY_BADGE_SRC, PLAY_LIVE, PLAY_URL } from './config';

const BUTTON_IDS = ['nav-play-btn', 'hero-play-btn', 'final-play-btn'] as const;

export function initPlay(): void {
  if (!PLAY_LIVE) return;
  for (const id of BUTTON_IDS) {
    const pill = document.getElementById(id);
    if (!pill) continue;
    const link = document.createElement('a');
    link.id = id;
    link.href = PLAY_URL;
    link.rel = 'noopener';
    if (PLAY_BADGE_SRC) {
      /* The official badge, unmodified; its clear space is the padding in styles.css. */
      link.className = 'play-badge';
      const img = document.createElement('img');
      img.src = PLAY_BADGE_SRC;
      img.alt = 'Get it on Google Play';
      img.height = 60;
      link.append(img);
    } else {
      link.className = 'play-btn';
      link.textContent = 'Get it on Google Play';
    }
    pill.replaceWith(link);
  }
  for (const qr of document.querySelectorAll<HTMLElement>('[data-qr]')) {
    qr.hidden = false;
  }
}
