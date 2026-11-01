/**
 * Shared by every page of the site (the brand page and the legal pages): the navbar's scrolled
 * state, the phone menu, and the Google Play buttons. Nothing here hides content.
 */
import { initPlay } from './play';

export function initShell(): void {
  const nav = document.querySelector<HTMLElement>('.nav');
  if (nav) {
    const onScroll = () => (nav.dataset.scrolled = String(window.scrollY > 24));
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
  }

  const menuBtn = document.querySelector<HTMLButtonElement>('.menu-btn');
  const overlay = document.getElementById('overlay');
  if (menuBtn && overlay) {
    const setMenu = (open: boolean) => {
      overlay.dataset.open = String(open);
      menuBtn.setAttribute('aria-expanded', String(open));
      menuBtn.setAttribute('aria-label', open ? 'Close menu' : 'Menu');
      document.body.classList.toggle('menu-open', open);
      /* The page behind the full-screen menu is out of reach of the keyboard while it is open. */
      for (const el of document.querySelectorAll('main, footer')) el.toggleAttribute('inert', open);
    };
    menuBtn.addEventListener('click', () => setMenu(overlay.dataset.open !== 'true'));
    overlay.addEventListener('click', (e) => {
      if ((e.target as Element).closest('a')) setMenu(false);
    });
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && overlay.dataset.open === 'true') {
        setMenu(false);
        menuBtn.focus();
      }
    });
  }

  initPlay();
}

initShell();
