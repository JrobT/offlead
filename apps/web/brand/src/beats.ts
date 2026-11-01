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
  /** File stem, e.g. "01-intro1" or "carousel". */
  stem: string;
  /** File extension. */
  ext: string;
  /** true for a looping <video>, false for a <img>. */
  isVideo: boolean;
  /** What the picture shows, for screen readers (the same text as in index.html). */
  alt: string;
}

export type Theme = 'light' | 'dark';
export const THEMES: readonly Theme[] = ['light', 'dark'];

/**
 * Where an asset lives for a theme. Every beat has a light and a dark capture, bare screens at
 * 9:16 made by `apps/web/e2e/play-screenshots.spec.ts` (the two videos are device clips).
 */
export const assetPath = (asset: BeatAsset, theme: Theme, ext = asset.ext): string =>
  `./assets/${theme}/${asset.stem}.${ext}`;

const still = (stem: string, alt: string): BeatAsset => ({
  stem,
  ext: 'webp',
  isVideo: false,
  alt,
});

export const BEATS: Beat[] = [
  {
    id: 'beat-intro',
    assets: [
      still('01-intro1', 'Offlead welcome screen: walks that fit your morning, with Teemo'),
      still('02-intro2', 'Offlead intro: where you are stays with you, on this phone'),
      still('03-intro3', 'Offlead intro: use your location or type a postcode instead'),
    ],
  },
  {
    id: 'beat-home',
    assets: [
      still(
        '04-home',
        'Offlead home screen: time goal chips for 20, 40 and 60 minutes, and Custom',
      ),
    ],
  },
  {
    id: 'beat-loops',
    // The clip is aria-hidden: the beat's heading and text say what it shows.
    assets: [
      {
        stem: 'carousel',
        ext: 'mp4',
        isVideo: true,
        alt: 'Offlead: swiping between three loop options on the map',
      },
    ],
  },
  {
    id: 'beat-walking',
    assets: [
      still('07-walking', 'Offlead walking screen: the route on the map, with time and distance'),
    ],
  },
  {
    id: 'beat-summary',
    assets: [still('08-summary', 'Offlead walk summary: 41 minutes, 2.8 km, 78% green')],
  },
  {
    id: 'beat-walks',
    assets: [still('09-walks', 'Offlead Walks: finished walks listed by month')],
  },
  {
    id: 'beat-stats',
    assets: [still('10-stats', 'Offlead Stats: steps, distance and time for the month')],
  },
  {
    id: 'beat-share',
    assets: [
      still(
        '11-share',
        'Offlead share card: a Story-sized graphic of the walk, with Share to stories',
      ),
    ],
  },
];

/** The theme the page shows: an explicit `data-theme` wins, else the system setting. */
export function currentTheme(): Theme {
  const set = document.documentElement.dataset.theme;
  if (set === 'light' || set === 'dark') return set;
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

/* ---------- IntersectionObserver wiring ---------- */

const PHONE_SCREEN = 'phone-screen';
const PHONE_CAPTION = 'phone-caption';

/** Stagger entrance animation classes. */
const ENTRANCE_CLASSES = ['ol-enter', 'ol-enter-delay-1', 'ol-enter-delay-2', 'ol-enter-delay-3'];

export function init(): void {
  const phoneScreen = document.getElementById(PHONE_SCREEN) as HTMLDivElement | null;
  const phoneCaption = document.getElementById(PHONE_CAPTION) as HTMLDivElement | null;
  if (!phoneScreen || !phoneCaption) return;

  /* The beat on show, so a theme change can redraw it. */
  let shown: Beat | null = null;

  function updatePhone(beat: Beat): void {
    shown = beat;
    const theme = currentTheme();
    /* The early return above guarantees these are non-null. */
    const ps = phoneScreen!;
    const pc = phoneCaption!;

    ps.innerHTML = '';
    pc.textContent = '';

    for (const asset of beat.assets) {
      if (asset.isVideo) {
        const video = document.createElement('video') as HTMLVideoElement;
        video.setAttribute('playsinline', '');
        video.setAttribute('preload', 'metadata');
        video.setAttribute('loop', '');
        video.muted = true;
        video.setAttribute('muted', '');
        video.setAttribute('aria-hidden', 'true');
        video.className = 'phone-video';

        const mp4Source = document.createElement('source') as HTMLSourceElement;
        mp4Source.src = assetPath(asset, theme, 'mp4');
        mp4Source.type = 'video/mp4';

        const webmSource = document.createElement('source') as HTMLSourceElement;
        webmSource.src = assetPath(asset, theme, 'webm');
        webmSource.type = 'video/webm';

        video.appendChild(mp4Source);
        video.appendChild(webmSource);
        ps.appendChild(video);

        /* Try to play after a microtask so the element is painted. */
        queueMicrotask(() => video.play().catch(() => {}));
      } else {
        const img = document.createElement('img') as HTMLImageElement;
        img.src = assetPath(asset, theme);
        img.alt = asset.alt;
        img.className = 'phone-still';
        img.loading = 'eager';
        ps.appendChild(img);
      }
    }
  }

  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (shown) updatePhone(shown);
  });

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
