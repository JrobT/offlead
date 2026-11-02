/**
 * The brand page: the living maps (lazy), the hero's time chips, the pinned "How it works" scene,
 * and the reveals. Content is never hidden waiting for a script: reveal classes are added here,
 * only to elements below the fold, and only when motion is allowed.
 */
import './shell';
import { initLoopBanner } from './loopBanner';
import { MAP_ENABLED } from './config';
import { afterFirstPaint, decideMap, isTooSlow, probeCapabilities, startMaps } from './mapLoader';
import type { LoopKey } from './hero';
import type { MapSection } from './mapLoader';

const root = document.documentElement;
const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
/** Phone width (same breakpoint as the CSS): no fade-ins below the fold, no pinned steps. */
const narrow = window.matchMedia('(max-width: 899px)').matches;
const hero = document.querySelector<HTMLElement>('.hero');
const finale = document.querySelector<HTMLElement>('.finale');

/* ---------- Motion switch: reduced motion, a slow device, or the hero's pause button ---------- */

let paused = reduced;
const motionBtn = document.querySelector<HTMLButtonElement>('.motion-btn');
function syncMotion(): void {
  if (!motionBtn) return;
  motionBtn.setAttribute('aria-pressed', String(paused));
  motionBtn.setAttribute('aria-label', paused ? 'Play motion' : 'Pause motion');
  const label = motionBtn.querySelector('span');
  if (label) label.textContent = paused ? 'Play motion' : 'Pause motion';
}
motionBtn?.addEventListener('click', () => {
  paused = !paused;
  syncMotion();
});
syncMotion();

/* ---------- The living maps ---------- */

const LENGTHS: Record<LoopKey, string> = { '20': '1.4 km', '40': '2.9 km', '60': '3.5 km' };

function startMapLayer(): void {
  if (!MAP_ENABLED || !hero) {
    root.dataset.map = 'poster';
    return;
  }
  const canvas = hero.querySelector('canvas');
  if (!canvas) return;
  /* `__offleadForce3d` lets a test run the map on a software renderer; it skips only the weak-device checks. */
  const force = Boolean((window as Window & { __offleadForce3d?: boolean }).__offleadForce3d);
  const decision = decideMap(probeCapabilities(canvas), force);
  root.dataset.map = decision.mode;
  if (decision.reason) root.dataset.mapReason = decision.reason;
  if (decision.mode === 'poster') return;

  afterFirstPaint(() => {
    const sections: MapSection[] = [
      { el: hero, options: { paused: () => paused, loop: '40' as LoopKey } },
    ];
    if (finale)
      sections.push({
        el: finale,
        options: { paused: () => paused, frame: 'finale', loop: '60' as LoopKey },
      });
    void startMaps(sections, {
      load: () => import('./hero'),
      onFail: (reason) => {
        root.dataset.map = 'poster';
        root.dataset.mapReason = reason;
      },
    }).then((maps) => {
      const map = maps[0];
      if (!map) return;
      const note = hero.querySelector('[data-km]');
      for (const chip of hero.querySelectorAll<HTMLButtonElement>('.chip')) {
        chip.addEventListener('click', () => {
          for (const c of hero.querySelectorAll('.chip'))
            c.setAttribute('aria-pressed', String(c === chip));
          const key = chip.dataset.loop as LoopKey;
          map.setLoop(key, !reduced);
          if (note) note.textContent = LENGTHS[key];
        });
      }
      /* A device that cannot hold the frame rate keeps the map, but still (DESIGN section 10). */
      if (!force) {
        window.setTimeout(() => {
          if (isTooSlow(map.frameGaps().slice(8))) {
            paused = true;
            root.dataset.mapReason = 'slow-frames';
            syncMotion();
          }
        }, 3500);
      }
    });
  });
}

/* ---------- Headline words for the line-by-line reveal (the words are already in the HTML) ---------- */

for (const el of document.querySelectorAll<HTMLElement>('[data-reveal="split"]')) {
  const text = (el.textContent ?? '').trim();
  el.setAttribute('aria-label', text);
  el.replaceChildren();
  text.split(/\s+/).forEach((word, i) => {
    const outer = document.createElement('span');
    outer.className = 'w';
    outer.setAttribute('aria-hidden', 'true');
    const inner = document.createElement('span');
    inner.style.setProperty('--i', String(i));
    inner.textContent = word;
    outer.append(inner);
    el.append(outer, ' ');
  });
}

/* ---------- Reveals: only with motion allowed, only below the fold; the hero plays once on load.
   On a phone only the hero plays: a quick flick otherwise scrolls onto blank space. ---------- */

if (!reduced && hero) {
  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        e.target.classList.remove('pre');
        io.unobserve(e.target);
      }
    },
    { rootMargin: '0px 0px -12% 0px' },
  );
  const items = [...document.querySelectorAll<HTMLElement>('[data-reveal]')];
  const intro = items.filter((el) => hero.contains(el));
  for (const el of intro) el.classList.add('pre');
  requestAnimationFrame(() =>
    requestAnimationFrame(() =>
      intro.forEach((el, i) => {
        el.style.transitionDelay = `${120 + i * 90}ms`;
        el.classList.remove('pre');
      }),
    ),
  );
  for (const el of items) {
    if (narrow || hero.contains(el) || el.getBoundingClientRect().top < window.innerHeight)
      continue;
    el.classList.add('pre');
    io.observe(el);
  }
}

/* ---------- How it works: the pinned phone follows the scroll ---------- */

const how = document.querySelector<HTMLElement>('.how');
if (how && !narrow) {
  const steps = [...how.querySelectorAll<HTMLElement>('.step')];
  const screens = [...how.querySelectorAll<HTMLElement>('.shot')];
  const bar = how.querySelector<HTMLElement>('.how-bar i');
  let lastStep = 0;
  const onHow = (): void => {
    const r = how.getBoundingClientRect();
    const p = Math.min(1, Math.max(0, -r.top / (r.height - window.innerHeight)));
    const step = Math.min(steps.length - 1, Math.floor(p * steps.length));
    bar?.style.setProperty('--p', p.toFixed(3));
    if (step === lastStep) return;
    lastStep = step;
    steps.forEach((s, i) => (s.dataset.on = String(i === step)));
    screens.forEach((s, i) => (s.dataset.on = String(i === step)));
  };
  window.addEventListener('scroll', onHow, { passive: true });
  onHow();
}

initLoopBanner();
startMapLayer();
