// The artwork for Offlead's icons (ICONS task): one source, read by build-icons.mjs, which
// turns it into the favicon, the web and Android icons and the Play graphics.
//
// Teemo is read, not copied: his head, collar and body come from the path data in
// src/ui/teemo/art.ts (Node 22 strips the types on import), and his colours from the
// `--ol-teemo-*` tokens in src/styles/tokens.css. Nothing in src/ui/teemo is changed. If he
// is redrawn there, re-run `node scripts/build-icons.mjs` and look at the contact sheet.
//
// Everything is flat-filled paths (no gradients, no clip paths), so the same data becomes an
// SVG and an Android VectorDrawable, which draws clip paths without anti-aliasing.
//
// The model: a node is either a group `{ place, children }` (place = translate, rotate, then
// scale, the order art.ts and SVG use) or a path `{ d, fill?, stroke?, width?, evenOdd? }`.
import { readFileSync } from 'node:fs';
import { isGroup, TEEMO_ART } from '../../src/ui/teemo/art.ts';

/** DESIGN.md tokens (light `primary`, dark `primary`, dark `bg`, `route`, `route-casing`). */
export const COLOR = {
  pine: '#14532D', // primary (light): the launcher background
  mint: '#86DCA8', // primary (dark): the disc behind him
  bgDark: '#0C1410', // bg (dark)
  white: '#FFFFFF',
  berry: '#C2185B', // route
  outline: '#CBD7CF', // Teemo's outline on dark (DESIGN.md section 7)
};

/** Teemo's colours by role, read from tokens.css (the light/default `:root` block). */
export function teemoColors() {
  const css = readFileSync(new URL('../../src/styles/tokens.css', import.meta.url), 'utf8');
  const colors = {};
  for (const [, role, value] of css.matchAll(/--ol-teemo-([a-z-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)) {
    colors[role] = value.toUpperCase();
  }
  for (const needed of [
    'fur',
    'fur-deep',
    'sheen',
    'muzzle',
    'nose',
    'eye',
    'pupil',
    'collar',
    'tag',
  ]) {
    if (!colors[needed]) throw new Error(`tokens.css has no --ol-teemo-${needed}`);
  }
  return colors;
}

const n = (v) => Math.round(v * 100) / 100;

export const ellipse = (cx, cy, rx, ry = rx) =>
  `M${n(cx - rx)} ${n(cy)}a${n(rx)} ${n(ry)} 0 1 0 ${n(2 * rx)} 0a${n(rx)} ${n(ry)} 0 1 0 ${n(-2 * rx)} 0Z`;

/** A tapered highlight, as art.ts draws them: a lens from `a` to `b` bulging towards `c`. */
export function lens(a, c, b, w) {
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
// Teemo's bust: the idle pose's head and collar on a torso that stops on the disc
// ---------------------------------------------------------------------------

/**
 * The disc behind him, in Teemo's 120 box. His head (about 70 wide, y 7 to 49) sits in it with the
 * muzzle and nose well inside the rim, and the collar crosses its lower third.
 */
export const DISC = { cx: 74, cy: 38, r: 45, left: 157, right: 77 };

/**
 * A tighter window for 16 to 48 px: the head fills the disc and the chest is only a hint.
 * `left` and `right` are the angles (degrees, y down) where the chest meets the rim.
 */
export const DISC_TIGHT = { cx: 76, cy: 29, r: 40, left: 152, right: 80 };

const pt = (v, deg) => [
  n(v.cx + v.r * Math.cos((deg * Math.PI) / 180)),
  n(v.cy + v.r * Math.sin((deg * Math.PI) / 180)),
];

/** His chest and shoulders, ending on the disc's rim so nothing needs clipping. */
function torsoPath(v) {
  const [lx, ly] = pt(v, v.left);
  const [rx, ry] = pt(v, v.right);
  return (
    `M47 43.5C40 46 35.5 50 ${lx} ${ly}A${v.r} ${v.r} 0 0 0 ${rx} ${ry}` +
    `C${n(rx + 1.1)} ${n(ry - 7.9)} 83.4 64 81.4 58C79.6 51 76 46 71 43Z`
  );
}

function findHead() {
  const found = (TEEMO_ART.idle.root.children ?? []).find((c) => isGroup(c) && c.name === 'head');
  if (!found) throw new Error('art.ts: the idle pose has no head group');
  return found;
}

function findParts(role) {
  return TEEMO_ART.idle.root.children.filter((c) => !isGroup(c) && c.fill === role);
}

/** Convert art.ts's tree to the model, keeping or dropping detail. */
function convert(node, colors, detail) {
  if (isGroup(node)) {
    const place = node.place ? { ...node.place } : undefined;
    const children = node.children.map((c) => convert(c, colors, detail)).filter(Boolean);
    return { place, children };
  }
  if (detail === 'small' && (node.fill === 'sheen' || node.stroke === 'pupil')) return null;
  const out = { d: node.d };
  if (node.fill) out.fill = colors[node.fill];
  if (node.stroke) {
    out.stroke = colors[node.stroke];
    out.width = node.width ?? 1.5;
  }
  return out;
}

/**
 * Teemo's bust in his own 120 box. `detail` 'full' keeps the coat's sheen, brow and smile;
 * 'small' (48 px and under) drops them, since they would only be mush.
 */
export function bust(detail = 'full', view = DISC) {
  const colors = teemoColors();
  const collar = [...findParts('collar'), ...findParts('tag')];
  if (collar.length < 3) throw new Error('art.ts: the idle pose lost its collar');
  return {
    children: [
      { d: torsoPath(view), fill: colors.fur },
      ...collar.map((c) => convert(c, colors, detail)),
      convert(findHead(), colors, detail),
    ],
  };
}

/** All of Teemo sitting (the idle pose, without his ground shadow) in his 120 box: for the feature graphic. */
export function sitting() {
  return { children: [convert(TEEMO_ART.idle.root, teemoColors(), 'full')] };
}

/**
 * The same bust as one colour with holes, for the themed (monochrome) icon: the disc-sized
 * silhouette with the eye, a sliver along the ear and the collar left clear.
 */
export function bustMono(color = '#000000', view = DISC) {
  const head = findHead();
  const headGroup = head.children[0]; // art.ts: the head() group
  const parts = headGroup.children.flatMap((c) => (isGroup(c) ? c.children : [c]));
  const skull = parts.find((p) => p.fill === 'fur'); // the first 'fur' path is skull + muzzle
  const farEar = parts.find((p) => p.fill === 'fur-deep');
  const nose = parts.find((p) => p.fill === 'nose');
  const eye = parts.find((p) => p.fill === 'eye');
  if (!skull || !farEar || !nose || !eye) throw new Error('art.ts: the head changed shape');
  const earEdge = lens([1.9, -13], [5.6, 0], [-7.2, 11.4], 0.75);
  const pupil = parts.find((p) => p.fill === 'pupil'); // the eye's dark centre
  const place = head.place;
  // A sliver along the collar's lower edge, so the head and the chest read as two shapes.
  const collarGap = lens([47.5, 51.6], [64, 59.8], [80.4, 54], 2);
  return {
    children: [
      { d: torsoPath(view) + collarGap, fill: color, evenOdd: true },
      {
        place,
        children: [
          { d: farEar.d, fill: color },
          { d: nose.d, fill: color },
          // evenodd: the skull with the eye and the ear's edge cut out of it.
          { d: `${skull.d}${eye.d}${earEdge}`, fill: color, evenOdd: true },
          ...(pupil ? [{ d: pupil.d, fill: color }] : []),
        ],
      },
    ],
  };
}

// ---------------------------------------------------------------------------
// Placing the bust on a canvas
// ---------------------------------------------------------------------------

/**
 * Put `tree` (in Teemo's 120 box) on a `size` canvas so the disc is centred at (cx, cy) with radius
 * `r` (canvas units). Returns a node.
 */
export function onCanvas(tree, { cx, cy, r }, view = DISC) {
  const k = r / view.r;
  return {
    place: { x: n(cx - k * view.cx), y: n(cy - k * view.cy), scale: k },
    children: tree.children,
  };
}

export const disc = (cx, cy, r, fill) => ({ d: ellipse(cx, cy, r), fill });

/** A rounded square covering the canvas (rx 0 for a full-bleed one). */
export function square(size, fill, rx = 0) {
  const k = Math.min(rx, size / 2);
  const d =
    `M${n(k)} 0H${n(size - k)}A${n(k)} ${n(k)} 0 0 1 ${size} ${n(k)}V${n(size - k)}` +
    `A${n(k)} ${n(k)} 0 0 1 ${n(size - k)} ${size}H${n(k)}A${n(k)} ${n(k)} 0 0 1 0 ${n(size - k)}` +
    `V${n(k)}A${n(k)} ${n(k)} 0 0 1 ${n(k)} 0Z`;
  return { d: rx ? d : `M0 0H${size}V${size}H0Z`, fill };
}

// ---------------------------------------------------------------------------
// Emitters
// ---------------------------------------------------------------------------

function placeAttr(p) {
  if (!p) return '';
  const t = [];
  if (p.x || p.y) t.push(`translate(${n(p.x ?? 0)} ${n(p.y ?? 0)})`);
  if (p.rotate) t.push(`rotate(${p.rotate})`);
  if (p.scale && p.scale !== 1) t.push(`scale(${n(p.scale * 1000) / 1000})`);
  return t.length ? ` transform="${t.join(' ')}"` : '';
}

/** SVG markup for a node. */
export function toSvg(node) {
  if (node.children) {
    return `<g${placeAttr(node.place)}>${node.children.map(toSvg).join('')}</g>`;
  }
  const attrs = [`d="${node.d}"`];
  if (node.stroke) {
    attrs.push(
      'fill="none"',
      `stroke="${node.stroke}"`,
      `stroke-width="${node.width}"`,
      'stroke-linecap="round"',
      'stroke-linejoin="round"',
    );
  } else {
    attrs.push(`fill="${node.fill}"`);
    if (node.evenOdd) attrs.push('fill-rule="evenodd"');
  }
  return `<path ${attrs.join(' ')}/>`;
}

/** A whole SVG document for the given nodes on a `size` canvas. */
export function svgDocument(size, nodes, { title } = {}) {
  const t = title ? `<title>${title}</title>` : '';
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}">` +
    `${t}${nodes.map(toSvg).join('')}</svg>\n`
  );
}

const pad = (depth) => '    '.repeat(depth);

function toAndroid(node, depth) {
  if (node.children) {
    const p = node.place ?? {};
    const attrs = [];
    if (p.x) attrs.push(`android:translateX="${n(p.x)}"`);
    if (p.y) attrs.push(`android:translateY="${n(p.y)}"`);
    if (p.rotate) attrs.push(`android:rotation="${p.rotate}"`);
    if (p.scale && p.scale !== 1) {
      const s = n(p.scale * 1000) / 1000;
      attrs.push(`android:scaleX="${s}"`, `android:scaleY="${s}"`);
    }
    const inner = node.children.map((c) => toAndroid(c, depth + 1)).join('\n');
    if (attrs.length === 0) return inner;
    return `${pad(depth)}<group ${attrs.join(' ')}>\n${inner}\n${pad(depth)}</group>`;
  }
  const attrs = [];
  if (node.stroke) {
    attrs.push(
      `android:strokeColor="${node.stroke}"`,
      `android:strokeWidth="${node.width}"`,
      'android:strokeLineCap="round"',
      'android:strokeLineJoin="round"',
    );
  } else {
    attrs.push(`android:fillColor="${node.fill}"`);
    if (node.evenOdd) attrs.push('android:fillType="evenOdd"');
  }
  attrs.push(`android:pathData="${node.d}"`);
  return `${pad(depth)}<path ${attrs.join('\n' + pad(depth + 1))} />`;
}

/** A VectorDrawable of `size` dp for the given nodes. */
export function androidVector(size, nodes, comment) {
  const c = comment ? `<!-- ${comment} -->\n` : '';
  return (
    `<?xml version="1.0" encoding="utf-8"?>\n${c}` +
    `<vector xmlns:android="http://schemas.android.com/apk/res/android"\n` +
    `    android:width="${size}dp"\n    android:height="${size}dp"\n` +
    `    android:viewportWidth="${size}"\n    android:viewportHeight="${size}">\n` +
    `${nodes.map((x) => toAndroid(x, 1)).join('\n')}\n</vector>\n`
  );
}
