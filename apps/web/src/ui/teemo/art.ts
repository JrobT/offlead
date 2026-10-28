// Teemo, the founder's black Labrador, drawn by hand as path data (T25).
//
// One source for both renderers: ui/teemo/Teemo.tsx turns these shapes into
// SVG (animated with Motion), and ui/teemo/canvas.ts draws the same shapes on
// the share card with Path2D. Everything sits in a 120 x 120 box with the
// ground at y = 110, so swapping poses never moves the layout.
//
// Drawing rules (DESIGN.md section 7, after Duolingo's shape language): a few
// rounded shapes, nothing pointy, geometric eyes, flat colour, a pill-shaped
// ground shadow, a strong silhouette and a slight quarter turn. Breed cues
// from the Labrador standard: a broad skull with a defined stop, a muzzle as
// long as the skull and not snipey, ears that hang close and are set rather
// far back, a short-coupled body, and the thick, tapering "otter" tail.

/** Colour roles; each is a `--ol-teemo-*` token in styles/tokens.css. */
export const TEEMO_ROLES = [
  'fur',
  'fur-deep',
  'sheen',
  'muzzle',
  'nose',
  'eye',
  'pupil',
  'tongue',
  'mouth',
  'collar',
  'tag',
  'shadow',
] as const;
export type TeemoRole = (typeof TEEMO_ROLES)[number];

export interface Part {
  d: string;
  fill?: TeemoRole;
  stroke?: TeemoRole;
  /** Stroke width in box units. */
  width?: number;
}

/** Where a group sits in its parent, applied before any animation. */
export interface Place {
  x?: number;
  y?: number;
  rotate?: number;
  scale?: number;
}

/** Groups that Teemo.tsx animates (tail wag, head tilt, blink, breathing). */
export type GroupName = 'body' | 'tail' | 'head' | 'ear' | 'eyes' | 'chest';

export interface Group {
  name?: GroupName;
  place?: Place;
  /** Pivot for the group's animation, in the group's own coordinates. */
  pivot?: [number, number];
  children: Array<Part | Group>;
}

export const TEEMO_POSES = ['idle', 'sniff', 'celebrate', 'rest', 'oops'] as const;
export type TeemoPose = (typeof TEEMO_POSES)[number];

export interface PoseArt {
  /** The pill under him; never outlined and never animated. */
  shadow: Part;
  root: Group;
}

export const isGroup = (x: Part | Group): x is Group => 'children' in x;

// ---------------------------------------------------------------------------
// Shape helpers (all output plain SVG path data, which Path2D also reads)
// ---------------------------------------------------------------------------

const n = (v: number) => Math.round(v * 100) / 100;

function ellipse(cx: number, cy: number, rx: number, ry = rx): string {
  return `M${n(cx - rx)} ${n(cy)}a${n(rx)} ${n(ry)} 0 1 0 ${n(2 * rx)} 0a${n(rx)} ${n(ry)} 0 1 0 ${n(-2 * rx)} 0Z`;
}

function rrect(x: number, y: number, w: number, h: number, r: number): string {
  const k = Math.min(r, w / 2, h / 2);
  return (
    `M${n(x + k)} ${n(y)}H${n(x + w - k)}a${n(k)} ${n(k)} 0 0 1 ${n(k)} ${n(k)}` +
    `V${n(y + h - k)}a${n(k)} ${n(k)} 0 0 1 ${n(-k)} ${n(k)}H${n(x + k)}` +
    `a${n(k)} ${n(k)} 0 0 1 ${n(-k)} ${n(-k)}V${n(y + k)}a${n(k)} ${n(k)} 0 0 1 ${n(k)} ${n(-k)}Z`
  );
}

const pill = (cx: number, cy: number, w: number, h: number) =>
  rrect(cx - w / 2, cy - h / 2, w, h, h / 2);

type Pt = [number, number];

/**
 * A tapered highlight: a lens from `a` to `b` bulging towards `c`, `w` thick
 * in the middle (negative `w` grows it to the other side). Sheen and contour
 * marks use it so they taper to points like brush strokes, never like wire.
 */
function lens(a: Pt, c: Pt, b: Pt, w: number): string {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = Math.hypot(dx, dy) || 1;
  const nx = (-dy / len) * w * 2;
  const ny = (dx / len) * w * 2;
  return (
    `M${n(a[0])} ${n(a[1])}Q${n(c[0])} ${n(c[1])} ${n(b[0])} ${n(b[1])}` +
    `Q${n(c[0] + nx)} ${n(c[1] + ny)} ${n(a[0])} ${n(a[1])}Z`
  );
}

// ---------------------------------------------------------------------------
// The head, drawn once around the middle of the skull and placed per pose.
// He faces right; the near (left) ear hangs behind the eye.
// ---------------------------------------------------------------------------

type Face = 'open' | 'down' | 'happy' | 'closed' | 'worried';

function head(face: Face, ear: Place = {}): Group {
  const eyes: Group = { name: 'eyes', pivot: [7.4, -5], children: eyeParts(face) };
  return {
    children: [
      // Far ear: just its top, peeking over the skull.
      {
        d: 'M2 -13.5C5 -18.5 11.5 -19 14 -15.5C15.5 -13 14 -10.5 11 -10C7 -9.5 2.5 -10 2 -13.5Z',
        fill: 'fur-deep',
      },
      // Skull and muzzle as one silhouette: broad skull, a defined stop, a
      // deep, square, medium-length muzzle (no snipey point).
      {
        d:
          'M-15 8C-19.5 -1 -15 -14.5 -2.5 -16.8C6 -18.3 12.5 -14 15.5 -7.2' +
          'C17.5 -5 22 -5 29.5 -5C35 -5 37.5 -1.5 37 3C36.6 9.6 33.6 14.6 27.6 15.2' +
          'L15 15.8C6 16.4 -10.5 16.5 -15 8Z',
        fill: 'fur',
      },
      // The muzzle in its lighter coat, from the stop to the nose.
      {
        d:
          'M15.2 -6.4C19 -5 23.5 -5 29.5 -5C35 -5 37.5 -1.5 37 3C36.6 9.6 33.6 14.6 27.6 15.2' +
          'L17.5 15.6C12.2 15.9 9.6 9.5 10.4 3.6C11 -0.6 12.6 -4.6 15.2 -6.4Z',
        fill: 'muzzle',
      },
      // Sheen: light catching the top of the skull.
      { d: lens([-11, -11], [-2, -17.5], [9, -12.5], 1.2), fill: 'sheen' },
      ...mouthParts(face),
      // Nose: a soft rounded block at the tip, with a glint.
      {
        d: 'M29.2 -6.2C33.6 -7.6 39.4 -5.6 39.4 -0.8C39.4 3 36.2 4.8 32.6 4.3C29.2 3.8 27.4 -4.8 29.2 -6.2Z',
        fill: 'nose',
      },
      { d: ellipse(35, -3.4, 1.8, 1.1), fill: 'sheen' },
      eyes,
      ...browParts(face),
      // Near ear: hangs close to the head, set rather far back.
      {
        name: 'ear',
        place: ear,
        pivot: [-6, -12],
        children: [
          {
            d: 'M-12.5 -12.5C-6.5 -16.5 2 -15.5 2.2 -9C2.4 -1.5 -1.8 8.5 -7.5 11.6C-12.8 14.5 -18 10.6 -18 3.4C-18 -3.8 -16.8 -9.8 -12.5 -12.5Z',
            fill: 'fur-deep',
          },
          { d: lens([0.4, -8.6], [0.4, 0.6], [-5.8, 8.8], 0.9), fill: 'sheen' },
        ],
      },
    ],
  };
}

function eyeParts(face: Face): Part[] {
  const eye = (px: number, py: number): Part[] => [
    { d: ellipse(7.4, -5, 4.8), fill: 'eye' },
    { d: ellipse(px, py, 3.3), fill: 'pupil' },
    { d: ellipse(px + 1.1, py - 1.2, 1.15), fill: 'eye' },
  ];
  switch (face) {
    case 'happy':
      return [{ d: 'M3 -3.6C4.6 -8.2 10 -8.2 11.6 -3.6', stroke: 'pupil', width: 2.4 }];
    case 'closed':
      return [{ d: 'M3 -5.2C4.8 -2.4 10 -2.4 11.8 -5.2', stroke: 'pupil', width: 2.2 }];
    case 'down':
      return eye(8.6, -3.6);
    case 'worried':
      return eye(8.2, -6.3);
    default:
      return eye(8.7, -4.8);
  }
}

function browParts(face: Face): Part[] {
  if (face === 'worried') {
    // Inner end raised: a gentle "oh no", not alarm.
    return [{ d: lens([2.2, -11.4], [6.6, -12.6], [11.2, -15.8], 0.8), fill: 'sheen' }];
  }
  if (face === 'closed' || face === 'happy') return [];
  return [{ d: lens([2.4, -12], [6.8, -14.6], [11.6, -11.6], 0.8), fill: 'sheen' }];
}

function mouthParts(face: Face): Part[] {
  if (face === 'happy') {
    return [
      // Open mouth, tongue out: the celebration.
      {
        d: 'M19.4 8.2C24 10.8 30 11 35.8 7.8C35.2 15.2 31 20.2 25.8 20.2C21.2 20.2 18.8 14.6 19.4 8.2Z',
        fill: 'mouth',
      },
      {
        d: 'M21.4 14.2C24.4 12.8 28.6 12.8 31 14.8C31.6 20 29.2 24.2 26.2 24.2C23 24.2 21 20.2 21.4 14.2Z',
        fill: 'tongue',
      },
      { d: 'M26.2 16V21.2', stroke: 'mouth', width: 1 },
    ];
  }
  if (face === 'worried') {
    return [
      {
        d: 'M35.2 9C31.8 9.8 28.8 8.8 25.8 9.6C23.8 10.2 21.8 10 20.6 9',
        stroke: 'pupil',
        width: 1.5,
      },
    ];
  }
  // A soft closed smile that curls up at the corner.
  return [
    {
      d: 'M35.6 8C31.4 10.6 25.2 11 20.6 9.2C19.4 8.7 18.8 7.6 19.4 6.6',
      stroke: 'pupil',
      width: 1.6,
    },
  ];
}

// ---------------------------------------------------------------------------
// Collar: brand pine with a round mint tag.
// ---------------------------------------------------------------------------

function collar(d: string, tag: Pt): Part[] {
  return [
    { d, fill: 'collar' },
    { d: ellipse(tag[0], tag[1], 4.2), fill: 'tag' },
    { d: ellipse(tag[0], tag[1] - 0.6, 1.2), fill: 'collar' },
  ];
}

// ---------------------------------------------------------------------------
// Bodies
// ---------------------------------------------------------------------------

/** Sitting, a quarter turn to the right: idle, celebrate and oops. */
function sitting(face: Face, opts: { tilt?: number; ear?: Place } = {}): PoseArt {
  return {
    shadow: { d: pill(56, 110.6, 88, 6.4), fill: 'shadow' },
    root: {
      name: 'body',
      pivot: [56, 110],
      children: [
        // Otter tail: thick at the root, tapering, the tip lifting off the ground.
        {
          name: 'tail',
          pivot: [34, 103],
          children: [
            {
              d: 'M34 98.4C25 98.6 16.6 99.6 11.6 97C9 95.6 6.4 97.4 7.6 100.4C9.6 105.6 20 108.6 36 108.6Z',
              fill: 'fur',
            },
          ],
        },
        // Far front leg, one step darker so the legs read as two.
        { d: rrect(64, 72, 10.5, 38, 5.25), fill: 'fur-deep' },
        { d: rrect(62, 103.4, 15, 7, 3.5), fill: 'fur-deep' },
        {
          name: 'chest',
          pivot: [56, 110],
          children: [
            // Torso: sloping back, round rump, deep chest.
            {
              d: 'M48 44C37 49 26.5 63 25.5 82C24.6 97 30 109.4 42 109.4H82C83.6 94 85 74 81.4 58C79.6 51 76 46 71 43Z',
              fill: 'fur',
            },
            // Haunch, with the back paw tucked in front of it.
            { d: ellipse(44, 92.5, 17, 15.5), fill: 'fur' },
            { d: lens([29, 86], [36, 74], [55, 80.5], 1.1), fill: 'sheen' },
            { d: rrect(40, 103, 22, 7.4, 3.7), fill: 'fur' },
            // Sheen along the back.
            { d: lens([49, 48.5], [33, 58], [29.5, 80], -1.3), fill: 'sheen' },
          ],
        },
        // Near front leg, a little ahead of the chest, and its paw.
        { d: rrect(74.6, 62, 12, 48, 6), fill: 'fur' },
        { d: lens([76.2, 70], [74.8, 85], [76.4, 100], -0.8), fill: 'sheen' },
        { d: rrect(73.4, 102.4, 19, 8, 4), fill: 'fur' },
        ...collar(
          'M48.6 43.6C57 50.6 69.6 52.4 79.6 47.4L81 54C70.4 59.2 56.4 57.6 46.8 50.8Z',
          [66, 58.4],
        ),
        {
          name: 'head',
          place: { x: 63, y: 30, rotate: opts.tilt ?? 0, scale: 1.2 },
          pivot: [0, 14],
          children: [head(face, opts.ear)],
        },
      ],
    },
  };
}

/** Standing, head down, nose to the ground: loading loops. */
function sniffing(): PoseArt {
  return {
    shadow: { d: pill(60, 110.6, 96, 6.4), fill: 'shadow' },
    root: {
      name: 'body',
      pivot: [56, 110],
      children: [
        // Tail up and happy while he works.
        {
          name: 'tail',
          pivot: [27, 62],
          children: [
            {
              d: 'M28.4 61C22 55 16 49 11.4 42.4C9.4 39.6 11.6 36.4 14.6 38.2C20.4 41.8 26.6 49.2 31.6 57Z',
              fill: 'fur',
            },
          ],
        },
        // Far legs, a step darker.
        { d: 'M40 82C38.4 90 38.4 97 40 104H48.4C47.6 97 48 90 50 84Z', fill: 'fur-deep' },
        { d: rrect(38.6, 103.8, 13, 6.6, 3.3), fill: 'fur-deep' },
        { d: rrect(61.6, 80, 9.6, 30, 4.8), fill: 'fur-deep' },
        { d: rrect(60.6, 104, 13, 6.6, 3.3), fill: 'fur-deep' },
        {
          name: 'chest',
          pivot: [56, 90],
          children: [
            // Short-coupled body, level topline.
            {
              d: 'M28 60C39 55 62 54.6 74 58C84 61 87 72 83 81C80 88.6 70 90.6 54 90.6C40 90.6 29.6 90.4 24.8 85C20.6 80 21 64 28 60Z',
              fill: 'fur',
            },
            { d: ellipse(33, 77, 13, 13.6), fill: 'fur' },
            { d: lens([30, 61.4], [50, 53.4], [70, 58.6], 1.2), fill: 'sheen' },
            { d: lens([22.6, 72], [27, 63.6], [40, 66], 1), fill: 'sheen' },
          ],
        },
        // Near legs: the hind one bends at the hock.
        { d: 'M26.4 82C23.6 90 24 97 27 104H37.4C36.2 98 37 92 40 86Z', fill: 'fur' },
        { d: rrect(25.6, 103.4, 15.4, 7.2, 3.6), fill: 'fur' },
        { d: rrect(69.6, 79, 10.6, 31, 5.3), fill: 'fur' },
        { d: rrect(68.6, 103.4, 15.4, 7.2, 3.6), fill: 'fur' },
        // Neck reaching down.
        {
          d: 'M64 60C74 54.6 84 58.6 88.6 68L82 86C77 80 70 75.6 63.6 73Z',
          fill: 'fur',
        },
        // No collar here: with his head down, the ear covers it.
        {
          name: 'head',
          place: { x: 84, y: 79, rotate: 46 },
          pivot: [-10, -8],
          children: [head('down')],
        },
      ],
    },
  };
}

/** Lying down, chin on his paws, eyes shut: empty states. */
function resting(): PoseArt {
  return {
    shadow: { d: pill(58, 110.6, 100, 6), fill: 'shadow' },
    root: {
      name: 'body',
      pivot: [50, 110],
      children: [
        // Tail curled round along the ground.
        {
          name: 'tail',
          pivot: [22, 104],
          children: [
            {
              d: 'M22 101.6C13 102.6 7.4 101 5.6 97.2C4.4 94.6 7 92.6 9.2 94.2C12.6 96.8 17.6 97.6 24.6 96.8Z',
              fill: 'fur',
            },
          ],
        },
        // Far paw, stretched forward.
        { d: rrect(60, 97, 38, 7, 3.5), fill: 'fur-deep' },
        {
          name: 'chest',
          pivot: [50, 110],
          children: [
            // A low, long mound.
            {
              d: 'M16.6 104.4C13.6 92 21.6 79.6 37.4 76.6C51.4 74 62 77 68 84L70 104.4Z',
              fill: 'fur',
            },
            { d: ellipse(30, 95, 14, 11.6), fill: 'fur' },
            { d: lens([22.6, 82], [38, 72.8], [56, 77.4], 1.2), fill: 'sheen' },
            { d: lens([18, 90], [24, 82.6], [37, 84.4], 0.9), fill: 'sheen' },
            { d: rrect(24, 103.2, 18, 7, 3.5), fill: 'fur' },
          ],
        },
        // No collar: his head rests over it.
        // Near paw in front, where his chin rests.
        { d: rrect(56, 102.6, 46, 7.6, 3.8), fill: 'fur' },
        {
          name: 'head',
          place: { x: 73, y: 85, rotate: -3, scale: 1.12 },
          pivot: [0, 14],
          children: [head('closed', { rotate: 6 })],
        },
      ],
    },
  };
}

export const TEEMO_ART: Record<TeemoPose, PoseArt> = {
  idle: sitting('open'),
  celebrate: sitting('happy', { ear: { rotate: -12 } }),
  oops: sitting('worried', { tilt: -14, ear: { rotate: 12 } }),
  sniff: sniffing(),
  rest: resting(),
};

/** Fill and stroke roles that belong to the body's outer shape (outlined on dark). */
export const SILHOUETTE_ROLES: ReadonlySet<TeemoRole> = new Set([
  'fur',
  'fur-deep',
  'muzzle',
  'nose',
  'collar',
  'tag',
  'tongue',
  'mouth',
]);

/** The SVG/CSS transform for a placement. */
export function placeTransform(p: Place | undefined): string | undefined {
  if (!p) return undefined;
  const t: string[] = [];
  if (p.x || p.y) t.push(`translate(${p.x ?? 0} ${p.y ?? 0})`);
  if (p.rotate) t.push(`rotate(${p.rotate})`);
  if (p.scale && p.scale !== 1) t.push(`scale(${p.scale})`);
  return t.length ? t.join(' ') : undefined;
}

export const TEEMO_BOX = 120;
