import { livingMap } from './hero.js';

const root = document.documentElement;
const params = new URLSearchParams(location.search);
for (const k of ['theme', 'font', 'walker']) if (params.has(k)) root.dataset[k] = params.get(k);
const shots = params.has('shots');
if (shots) root.dataset.shots = '';

// -- Theme ---------------------------------------------------------------------------------
const darkMQ = matchMedia('(prefers-color-scheme: dark)');
const resolve = () => {
  const t = root.dataset.theme;
  root.dataset.resolvedTheme = t === 'auto' ? (darkMQ.matches ? 'dark' : 'light') : t;
  dispatchEvent(new Event('themechange'));
};
resolve();
darkMQ.addEventListener('change', resolve);

// -- Mock-up controls ----------------------------------------------------------------------
const syncReview = () =>
  document.querySelectorAll('.review button').forEach((b) =>
    b.setAttribute('aria-pressed', String(root.dataset[b.dataset.set] === b.dataset.v)),
  );
document.querySelector('.review').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  root.dataset[b.dataset.set] = b.dataset.v;
  resolve();
  syncReview();
});
syncReview();

// -- Motion switch: reduced motion, or the hero's pause button -----------------------------------
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
let paused = reduced || shots;
const motionBtn = document.querySelector('.motion-btn');
const syncMotion = () => {
  // Stills show the button as it looks while the map moves.
  const showPaused = paused && !shots;
  motionBtn.setAttribute('aria-pressed', String(showPaused));
  motionBtn.querySelector('span').textContent = showPaused ? 'Play motion' : 'Pause motion';
  motionBtn.setAttribute('aria-label', showPaused ? 'Play motion' : 'Pause motion');
};
motionBtn.addEventListener('click', () => {
  paused = !paused;
  syncMotion();
});
syncMotion();

// -- Navbar and the phone menu --------------------------------------------------------------------
const nav = document.querySelector('.nav');
const onScroll = () => (nav.dataset.scrolled = String(scrollY > 24));
addEventListener('scroll', onScroll, { passive: true });
onScroll();
const menuBtn = document.querySelector('.menu-btn');
const overlay = document.getElementById('overlay');
const setMenu = (open) => {
  overlay.dataset.open = String(open);
  menuBtn.setAttribute('aria-expanded', String(open));
  menuBtn.setAttribute('aria-label', open ? 'Close menu' : 'Menu');
};
menuBtn.addEventListener('click', () => setMenu(overlay.dataset.open !== 'true'));
overlay.addEventListener('click', (e) => e.target.closest('a') && setMenu(false));
addEventListener('keydown', (e) => e.key === 'Escape' && setMenu(false));

// -- The living map: the hero, and the finale at dusk ------------------------------------------------
const hero = document.querySelector('.hero');
const note = hero.querySelector('[data-km]');
livingMap(hero, { paused: () => paused })
  .then((map) => {
    if (!map) return;
    const lengths = { 20: '1.4 km', 40: '2.9 km', 60: '3.5 km' };
    hero.querySelectorAll('.chip').forEach((chip) =>
      chip.addEventListener('click', () => {
        hero.querySelectorAll('.chip').forEach((c) => c.setAttribute('aria-pressed', String(c === chip)));
        map.setLoop(chip.dataset.loop, !reduced);
        note.textContent = lengths[chip.dataset.loop];
      }),
    );
  })
  .catch((err) => console.error('living map', err));
livingMap(document.querySelector('.finale'), { paused: () => paused, frame: 'finale', loop: '60' }).catch((err) =>
  console.error('finale map', err),
);

// -- Headline words for the line-by-line reveal (the words are already in the HTML) ---------------------
for (const el of document.querySelectorAll('[data-reveal="split"]')) {
  let i = 0;
  el.innerHTML = el.textContent
    .trim()
    .split(/\s+/)
    .map((w) => `<span class="w"><span style="--i:${i++}">${w}</span></span>`)
    .join(' ');
  el.setAttribute('aria-label', el.textContent);
}

// -- Reveals: only with motion allowed, only below the fold; the hero plays once on load ---------------
if (!reduced && !shots) {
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
  const items = [...document.querySelectorAll('[data-reveal]')];
  const intro = items.filter((el) => hero.contains(el));
  intro.forEach((el) => el.classList.add('pre'));
  requestAnimationFrame(() =>
    requestAnimationFrame(() =>
      intro.forEach((el, i) => {
        el.style.transitionDelay = `${120 + i * 90}ms`;
        el.classList.remove('pre');
      }),
    ),
  );
  for (const el of items) {
    if (hero.contains(el) || el.getBoundingClientRect().top < innerHeight) continue;
    el.classList.add('pre');
    io.observe(el);
  }
}

// -- How it works: the pinned phone follows the scroll ------------------------------------------------------
const how = document.querySelector('.how');
const steps = [...how.querySelectorAll('.step')];
const screens = [...how.querySelectorAll('.shot')];
const bar = how.querySelector('.how-bar i');
let lastStep = 0;
function onHow() {
  const r = how.getBoundingClientRect();
  const p = Math.min(1, Math.max(0, -r.top / (r.height - innerHeight)));
  const step = Math.min(steps.length - 1, Math.floor(p * steps.length));
  bar.style.setProperty('--p', p.toFixed(3));
  if (step === lastStep) return;
  lastStep = step;
  steps.forEach((s, i) => (s.dataset.on = String(i === step)));
  screens.forEach((s, i) => (s.dataset.on = String(i === step)));
}
addEventListener('scroll', onHow, { passive: true });
onHow();
