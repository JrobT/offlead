/**
 * Beat controller: swaps the phone screen content as each beat scrolls into
 * view using an IntersectionObserver. Exports nothing that the 3D scene
 * would need — scene.ts is a separate dynamic import.
 */

/* Beat definitions — eight sections matching DESIGN §10. */
export interface Beat {
  /** The HTML id of the section (e.g. "beat-intro"). */
  id: string;
  /** Which asset set to show in the phone: a still or a looping video. */
  assets: BeatAsset[];
}

export interface BeatAsset {
  /** File stem, e.g. "01-intro1" or "carousel-light". */
  stem: string;
  /** File extension. */
  ext: string;
  /** true for a looping <video>, false for a <img>. */
  isVideo: boolean;
  /** Sub-directory under assets: "light", "dark" or "screenshots". */
  dir: string;
}

export const BEATS: Beat[] = [
  {
    id: 'beat-intro',
    assets: [
      { stem: '01-intro1', ext: 'webp', isVideo: false, dir: 'light' },
      { stem: '02-intro2', ext: 'webp', isVideo: false, dir: 'light' },
      { stem: '03-intro3', ext: 'webp', isVideo: false, dir: 'light' },
    ],
  },
  {
    id: 'beat-home',
    assets: [{ stem: '06-home40', ext: 'webp', isVideo: false, dir: 'light' }],
  },
  {
    id: 'beat-loops',
    assets: [{ stem: '08-loops', ext: 'webp', isVideo: false, dir: 'light' }],
  },
  {
    id: 'beat-walking',
    assets: [{ stem: '04-walking', ext: 'png', isVideo: false, dir: 'screenshots' }],
  },
  {
    id: 'beat-summary',
    assets: [{ stem: '05-walk-done', ext: 'png', isVideo: false, dir: 'screenshots' }],
  },
  {
    id: 'beat-walks',
    assets: [{ stem: '06-walks', ext: 'png', isVideo: false, dir: 'screenshots' }],
  },
  {
    id: 'beat-stats',
    assets: [{ stem: '07-stats', ext: 'png', isVideo: false, dir: 'screenshots' }],
  },
  {
    id: 'beat-share',
    assets: [{ stem: '08-share-card', ext: 'png', isVideo: false, dir: 'screenshots' }],
  },
];

/* ---------- IntersectionObserver wiring ---------- */

const PHONE_SCREEN = 'phone-screen';
const PHONE_CAPTION = 'phone-caption';

/** Stagger entrance animation classes. */
const ENTRANCE_CLASSES = ['ol-enter', 'ol-enter-delay-1', 'ol-enter-delay-2', 'ol-enter-delay-3'];

export function init(): void {
  const phoneScreen = document.getElementById(PHONE_SCREEN) as HTMLDivElement | null;
  const phoneCaption = document.getElementById(PHONE_CAPTION) as HTMLDivElement | null;
  if (!phoneScreen || !phoneCaption) return;

  /* Current beat index (0-based). */

  function updatePhone(beat: Beat): void {
    /* The early return above guarantees these are non-null. */
    const ps = phoneScreen!;
    const pc = phoneCaption!;

    ps.innerHTML = '';
    pc.textContent = '';

    for (const asset of beat.assets) {
      const assetPath = `./assets/${asset.dir}/${asset.stem}.${asset.ext}`;
      if (asset.isVideo) {
        const video = document.createElement('video') as HTMLVideoElement;
        video.setAttribute('playsinline', '');
        video.setAttribute('preload', 'metadata');
        video.setAttribute('loop', '');
        video.setAttribute('muted', '');
        video.setAttribute('aria-hidden', 'true');
        video.className = 'phone-video';

        const mp4Source = document.createElement('source') as HTMLSourceElement;
        mp4Source.src = `./assets/${asset.dir}/${asset.stem}.mp4`;
        mp4Source.type = 'video/mp4';

        const webmSource = document.createElement('source') as HTMLSourceElement;
        webmSource.src = `./assets/${asset.dir}/${asset.stem}.webm`;
        webmSource.type = 'video/webm';

        video.appendChild(mp4Source);
        video.appendChild(webmSource);
        ps.appendChild(video);

        /* Try to play after a microtask so the element is painted. */
        queueMicrotask(() => video.play().catch(() => {}));
      } else {
        const img = document.createElement('img') as HTMLImageElement;
        img.src = assetPath;
        img.alt = `Offlead app screenshot: ${asset.stem}`;
        img.className = 'phone-still';
        img.loading = 'eager';
        ps.appendChild(img);
      }
    }
  }

  /* Observe every beat section. */
  const sections = document.querySelectorAll<HTMLElement>('[data-beat]');
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const beatIndex = Number(entry.target.getAttribute('data-beat'));
        if (beatIndex < 0 || beatIndex >= BEATS.length) continue;
        updatePhone(BEATS[beatIndex]!);

        /* Update caption. */
        const heading = (entry.target as HTMLElement).querySelector(
          'h2',
        ) as HTMLHeadingElement | null;
        if (heading) {
          const text = heading.textContent;
          phoneCaption.textContent = text ?? '';
        }
      }
    },
    { threshold: 0.4 },
  );

  for (const section of sections) {
    observer.observe(section);
  }

  /* Staggered entrance for visible sections. */
  const allSections = document.querySelectorAll<HTMLElement>('[data-beat]');
  const entranceObserver = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const idx = Array.from(allSections).indexOf(entry.target as HTMLElement);
        if (idx < 0) continue;
        const el = entry.target as HTMLElement;
        el.classList.add('ol-enter');
        const delay = ENTRANCE_CLASSES[1 + (idx % (ENTRANCE_CLASSES.length - 1))];
        if (delay) el.classList.add(delay);
        entranceObserver.unobserve(entry.target as HTMLElement);
      }
    },
    { threshold: 0.15 },
  );

  for (const section of allSections) {
    entranceObserver.observe(section);
  }
}
