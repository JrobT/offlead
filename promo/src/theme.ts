// Offlead's tokens for the promo (DESIGN.md §1, §2, §5, §7). The one place to tweak the video.

export const FPS = 60;
export const WIDTH = 1080;
export const HEIGHT = 1920;
export const DURATION = 30 * FPS; // 1800 frames

/** Dark theme (DESIGN.md §1). No other colours are used. */
export const C = {
  bg: '#0C1410',
  surface: '#142019',
  borderSubtle: '#283930',
  text: '#EAF1EC',
  textMuted: '#A2B3A8',
  primary: '#86DCA8',
  primaryLip: '#4FA877',
  onPrimary: '#08200F',
  primarySoft: '#173524',
  route: '#FF5C9A',
  accent: '#FF7FB0',
  teemoOutline: '#CBD7CF',
  // The map (DESIGN.md §1 "Map style", dark).
  mapLand: '#18211D',
  mapPark: '#24402F',
  mapWood: '#2D4B3A',
  mapWater: '#28414F',
  mapRoad: '#3B473F',
} as const;

export const FONT_DISPLAY = "'Nunito', ui-rounded, system-ui, sans-serif";
export const FONT_BODY = "'Figtree', system-ui, sans-serif";

/** The app's springs (DESIGN.md §5), mass 1. */
export const SPRING = {
  enter: { stiffness: 600, damping: 36, mass: 1 },
  pop: { stiffness: 1000, damping: 38, mass: 1 },
  glide: { stiffness: 700, damping: 42, mass: 1 },
  teemo: { stiffness: 400, damping: 22, mass: 1 },
} as const;

/** The site's reveal curve (DESIGN.md §10): expo out, no bounce. */
export const EXPO_OUT = [0.16, 1, 0.3, 1] as const;
/** The route draw and progress fills (DESIGN.md §5 ease-in-out). */
export const EASE_IN_OUT = [0.45, 0, 0.2, 1] as const;

/** 40 ms between items arriving together (DESIGN.md §5 stagger). */
export const STAGGER = Math.round(0.04 * FPS);
/** 32 ms between words of a headline (DESIGN.md §10). */
export const WORD_STAGGER = Math.round(0.032 * FPS);

// ---- 124 BPM beat grid -------------------------------------------------------------------
// One beat = 60 / 124 s = 0.48387 s = 29.032 frames at 60 fps; a bar is 4 beats; 30 s ≈ 62 beats.
// Drop a track in at public/music/track.mp3 (124 BPM, first downbeat at 0:00) to replace the
// generated one; every cue below lands on this grid.
export const BPM = 124;
export const FRAMES_PER_BEAT = (60 / BPM) * FPS;
export const beatFrame = (n: number) => Math.round(n * FRAMES_PER_BEAT);

/** Scene cues, in beats. */
export const CUE = {
  hook: 0, // 0:00 "Morning! How long have you got?"
  chip20: 4, // 0:01.9 chips pop, one a beat
  chip40: 5,
  chip60: 6,
  tap40: 7, // 0:03.4 40 min tapped
  app: 8, // 0:03.9 downbeat: the phone tilts in
  teemo: 12, // 0:05.8 Teemo hops in
  sniff: 10, // 0:04.8 "Teemo's sniffing out loops near you…"
  toLoops: 18, // 0:08.7 home → loops
  loops: 22, // 0:10.6 the map, three loops, the route draws
  shuffle: 30, // 0:14.5 Shuffle: a new loop draws
  pocket: 36, // 0:17.4 pocket the phone
  done: 42, // 0:20.3 walk done (chime)
  share: 45, // 0:21.8 the share card
  cta: 48, // 0:23.2 downbeat: pull back to the cascade
  logo: 52, // 0:25.2 the screens part, the logo settles
  hop: 54, // 0:26.1 Teemo's happy hop
  end: 62, // 0:30
} as const;
