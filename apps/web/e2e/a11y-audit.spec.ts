// Task 26, pass A: an accessibility audit driver. NOT part of CI: it is skipped unless A11Y_AUDIT=1.
//
//   A11Y_AUDIT=1 A11Y_OUT=/some/dir PORT=5181 pnpm exec playwright test e2e/a11y-audit.spec.ts \
//     --project=mobile-light --workers=3
//
// It opens every screen and state the app has (one `test` per state), then for each state runs the
// same checks under a matrix of settings, on one open page, so a state is reached once per width:
//
//   mobile 375 px:  light 100%, dark 100%, light 200%, dark 200%, light reduced motion,
//                   light with WCAG 1.4.12 text spacing, 320 px at 200% (reflow)
//   desktop 1280:   light 100%, dark 100%, light 200%
//
// Each run: axe (WCAG 2.2 AA plus best practice), the DOM checks in `auditDom` (touch targets,
// horizontal scroll, clipped text, headings, landmarks, live regions, text size), a screenshot;
// then a Tab walk (focus order, visible focus, obscured focus, unreachable controls) at 375 and
// 1280, and a dialog probe where the state is a dialog. It also runs two keyboard-only journeys (J1 to J3,
// J4) and takes close-ups of keyboard focus. Results go to `A11Y_OUT/<state>.json` and `A11Y_OUT/shots/`;
// nothing is asserted: this is a measuring tool, and docs/audits/accessibility.md is written from its output.
//
// Locations are London fixtures (Clapham), never anyone's real position.
import AxeBuilder from '@axe-core/playwright';
import { decodePolyline, type Line } from '@offlead/core';
import {
  devices,
  expect,
  test,
  type Browser,
  type BrowserContextOptions,
  type Page,
} from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { syntheticWalk } from '../../../packages/core/src/syntheticWalk';
import { LONDON_QUERY, LONDON_START, makeLoops } from '../src/features/loops/fixtures';
import { buildLoopLink } from '../src/features/share/loopLink';
import { DATA_BASE_STORAGE_KEY } from '../src/lib/dogData/config';
import { buildGreenArchive, buildPinsArchive, rangeResponse } from '../src/lib/dogData/fixture';
import { fixtureDraft, fixtureFinished, fixtureLoop } from '../src/features/summary/fixtures';
import { WALKING_PATH } from '../src/features/walking/paths';
import { installFakeGeolocation, type Fix } from './geo-support';
import { held, holdFrames, releaseFrames } from './hold-support';
import { stubBasemap } from './map-support';
import { POSTCODE_FILES, routePostcodeFiles } from './postcodeFiles';
import { firstVisitRealMotion, realMotion } from './storage';

test.skip(process.env.A11Y_AUDIT !== '1', 'Manual audit driver: set A11Y_AUDIT=1');
test.describe.configure({ mode: 'parallel' });
// The audit looks at the app as people get it: real motion, not the e2e fast motion (storage.ts).
test.use({ video: 'off', trace: 'off', screenshot: 'off', storageState: realMotion });

const OUT = path.resolve(process.env.A11Y_OUT ?? 'test-results/a11y-audit');
const BASE_URL = `http://localhost:${process.env.PORT ?? 5173}`;
/** A London start (never a personal location): Clapham Common. */
const LONDON = { latitude: 51.4618, longitude: -0.1384 };
/** Where the fake clock starts on the walking states. */
const T0 = Date.UTC(2026, 9, 28, 9, 0, 0);

// -- the matrix ---------------------------------------------------------------------------------

interface Cfg {
  id: string;
  width: number;
  height: number;
  scheme: 'light' | 'dark';
  scale: 100 | 200;
  reduced?: boolean;
  spacing?: boolean;
}
const MOBILE: Cfg[] = [
  { id: 'm-light-100', width: 375, height: 740, scheme: 'light', scale: 100 },
  { id: 'm-dark-100', width: 375, height: 740, scheme: 'dark', scale: 100 },
  { id: 'm-light-200', width: 375, height: 740, scheme: 'light', scale: 200 },
  { id: 'm-dark-200', width: 375, height: 740, scheme: 'dark', scale: 200 },
  {
    id: 'm-light-100-reduced',
    width: 375,
    height: 740,
    scheme: 'light',
    scale: 100,
    reduced: true,
  },
  {
    id: 'm-light-100-spacing',
    width: 375,
    height: 740,
    scheme: 'light',
    scale: 100,
    spacing: true,
  },
  { id: 'm320-light-200', width: 320, height: 568, scheme: 'light', scale: 200 },
];
const DESKTOP: Cfg[] = [
  { id: 'd-light-100', width: 1280, height: 800, scheme: 'light', scale: 100 },
  { id: 'd-dark-100', width: 1280, height: 800, scheme: 'dark', scale: 100 },
  { id: 'd-light-200', width: 1280, height: 800, scheme: 'light', scale: 200 },
];

const SPACING_CSS = `
  *:not(svg):not(svg *) { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; }
  p { margin-bottom: 2em !important; }
`;

async function applyConfig(page: Page, cfg: Cfg, finish = false) {
  await page.setViewportSize({ width: cfg.width, height: cfg.height });
  await page.emulateMedia({
    colorScheme: cfg.scheme,
    reducedMotion: cfg.reduced ? 'reduce' : 'no-preference',
  });
  await page.evaluate(
    ({ scale, spacing, css }) => {
      let style = document.getElementById('a11y-audit-style');
      if (!style) {
        style = document.createElement('style');
        style.id = 'a11y-audit-style';
        document.head.appendChild(style);
      }
      style.textContent = `html { font-size: ${scale}% !important; }${spacing ? css : ''}`;
    },
    { scale: cfg.scale, spacing: Boolean(cfg.spacing), css: SPACING_CSS },
  );
  await settle(page, finish);
}

/**
 * `finish` runs every finite animation to its end. The walking states run on Playwright's fake clock,
 * which leaves Motion's opacity animations stuck at their first frame (the nudge card stayed at
 * opacity 0 in the first run), so a screenshot would show a card that a real phone shows.
 */
async function settle(page: Page, finish = false) {
  await page.evaluate(() => document.fonts.ready);
  if (finish) {
    await page.evaluate(() =>
      document.getAnimations().forEach((a) => {
        if (a.effect?.getTiming().iterations === Infinity) return;
        try {
          a.finish();
        } catch {
          // an animation that cannot finish is left as it is
        }
      }),
    );
  }
  await page
    .waitForFunction(
      () => {
        const sheet = document.querySelector<HTMLElement>('[data-testid=sheet]');
        const moving = document.querySelector<HTMLElement>('[data-map-moving]');
        return (
          (!sheet || sheet.dataset.settled !== 'false') &&
          (!moving || moving.dataset.mapMoving !== 'true')
        );
      },
      null,
      { timeout: 6000 },
    )
    .catch(() => undefined);
  await page.waitForTimeout(450);
}

// -- the checks, run in the page ---------------------------------------------------------------

interface DomAudit {
  title: string;
  lang: string;
  viewportMeta: string;
  rootFontPx: number;
  docOverflowX: number;
  scrollersX: { el: string; scrollW: number; clientW: number }[];
  offscreen: { el: string; left: number; right: number }[];
  clipped: { kind: 'x' | 'y'; el: string; scroll: number; client: number; ellipsis: boolean }[];
  targets: {
    total: number;
    small: {
      el: string;
      w: number;
      h: number;
      visualW: number;
      visualH: number;
      inline: boolean;
    }[];
    obscured: { el: string; by: string }[];
    unreachable: string[];
  };
  headings: { level: number; text: string }[];
  landmarks: { role: string; name: string }[];
  live: { el: string; kind: string; text: string }[];
  liveLog: { kind: string; el: string; text: string }[];
  smallText: { el: string; px: number }[];
  /** Text (and placeholders) under 4.5:1 (3:1 for large text), where the background is a flat colour. */
  lowContrast: { el: string; ratio: number; fg: string; bg: string; px: number; kind: string }[];
  activeElement: string;
  mapLabels: string[];
  animations: { name: string; target: string; durationMs: number; iterations: string }[];
}

/** Everything that is checked by measuring the DOM. Self-contained: it is serialised into the page. */
function auditDom(): DomAudit {
  const vw = document.documentElement.clientWidth;
  const vh = window.innerHeight;
  const describe = (node: Element): string => {
    const el = node as HTMLElement;
    const testid = el.dataset?.testid ? `[data-testid=${el.dataset.testid}]` : '';
    const role = el.getAttribute('role') ? `[role=${el.getAttribute('role')}]` : '';
    const text = (el.getAttribute('aria-label') ?? el.textContent ?? '')
      .trim()
      .replace(/\s+/g, ' ')
      .slice(0, 40);
    return `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}${testid}${role} "${text}"`;
  };
  const isVisible = (el: Element): boolean => {
    const s = getComputedStyle(el);
    if (s.display === 'none' || s.visibility === 'hidden') return false;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return false;
    return !el.closest('[inert],[aria-hidden="true"],[hidden],.sr-only');
  };
  const inMap = (el: Element) =>
    Boolean(el.closest('.maplibregl-map,.maplibregl-canvas-container'));
  const all = Array.from(document.body.querySelectorAll('*'));

  // Horizontal overflow and clipping.
  const scrollersX: DomAudit['scrollersX'] = [];
  const clipped: DomAudit['clipped'] = [];
  const offscreen: DomAudit['offscreen'] = [];
  for (const el of all) {
    if (!isVisible(el) || inMap(el)) continue;
    const s = getComputedStyle(el);
    const h = el as HTMLElement;
    if (h.clientWidth <= 2 || h.clientHeight <= 2) continue; // visually-hidden helpers
    if ((s.overflowX === 'auto' || s.overflowX === 'scroll') && h.scrollWidth > h.clientWidth + 1) {
      scrollersX.push({ el: describe(el), scrollW: h.scrollWidth, clientW: h.clientWidth });
    }
    if ((s.overflowX === 'hidden' || s.overflowX === 'clip') && h.scrollWidth > h.clientWidth + 1) {
      clipped.push({
        kind: 'x',
        el: describe(el),
        scroll: h.scrollWidth,
        client: h.clientWidth,
        ellipsis: s.textOverflow === 'ellipsis',
      });
    }
    if (
      (s.overflowY === 'hidden' || s.overflowY === 'clip') &&
      h.scrollHeight > h.clientHeight + 1
    ) {
      clipped.push({
        kind: 'y',
        el: describe(el),
        scroll: h.scrollHeight,
        client: h.clientHeight,
        ellipsis: false,
      });
    }
    const r = el.getBoundingClientRect();
    if (
      (r.right > vw + 1 || r.left < -1) &&
      !el.closest('[data-testid=loop-carousel]') &&
      !scrollersX.some((x) => x.el === describe(el))
    ) {
      offscreen.push({ el: describe(el), left: Math.round(r.left), right: Math.round(r.right) });
    }
  }

  // Targets: size of the real hit area (a ::before that grows a control counts), obscured, unreachable.
  const selector =
    'a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=link],' +
    '[role=radio],[role=checkbox],[role=switch],[role=slider],[role=tab],[role=menuitem],' +
    '[tabindex]:not([tabindex="-1"]),label:has(input[type=radio]),label:has(input[type=checkbox])';
  const candidates = (Array.from(document.querySelectorAll(selector)) as HTMLElement[]).filter(
    (el) => {
      if (!isVisible(el) || inMap(el)) return false;
      if (el.matches('input[type=radio],input[type=checkbox]') && el.closest('label')) return false; // the label is the target
      if (el.matches('input') && el.getBoundingClientRect().width <= 2) return false;
      if (el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true') return false;
      // A scrolling region that only holds focus for arrow keys is not a "target".
      return true;
    },
  );
  const small: DomAudit['targets']['small'] = [];
  const obscured: DomAudit['targets']['obscured'] = [];
  for (const el of candidates) {
    el.scrollIntoView({ block: 'center', inline: 'center' });
    const r = el.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    const inside = (x: number, y: number) => {
      const hit = document.elementFromPoint(x, y);
      return Boolean(hit) && (el === hit || el.contains(hit));
    };
    if (cx < 0 || cy < 0 || cx > vw || cy > vh) continue;
    if (!inside(cx, cy)) {
      const by = document.elementFromPoint(cx, cy);
      obscured.push({ el: describe(el), by: by ? describe(by) : 'nothing' });
      continue;
    }
    let left = 0;
    let right = 0;
    let up = 0;
    let down = 0;
    while (left < 120 && inside(cx - left - 2, cy)) left += 2;
    while (right < 120 && inside(cx + right + 2, cy)) right += 2;
    while (up < 120 && inside(cx, cy - up - 2)) up += 2;
    while (down < 120 && inside(cx, cy + down + 2)) down += 2;
    const w = left + right;
    const h = up + down;
    if (Math.min(w, h) < 44) {
      small.push({
        el: describe(el),
        w,
        h,
        visualW: Math.round(r.width),
        visualH: Math.round(r.height),
        inline: getComputedStyle(el).display === 'inline',
      });
    }
  }
  window.scrollTo(0, 0);
  document.querySelectorAll('main,[data-testid=sheet] *').forEach((el) => {
    if ((el as HTMLElement).scrollTop) (el as HTMLElement).scrollTop = 0;
  });

  const headings = Array.from(document.querySelectorAll('h1,h2,h3,h4,h5,h6,[role=heading]'))
    .filter(isVisible)
    .map((h) => ({
      level: Number(h.tagName.startsWith('H') ? h.tagName[1] : h.getAttribute('aria-level')),
      text: (h.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 60),
    }));
  const landmarks = Array.from(
    document.querySelectorAll(
      'main,nav,header,footer,aside,form[aria-label],form[aria-labelledby],section[aria-label],' +
        'section[aria-labelledby],[role=main],[role=navigation],[role=banner],[role=contentinfo],' +
        '[role=complementary],[role=region],[role=search],[role=dialog],[role=alertdialog]',
    ),
  )
    .filter((el) => !inMap(el))
    .map((el) => ({
      role: el.getAttribute('role') ?? el.tagName.toLowerCase(),
      name:
        el.getAttribute('aria-label') ??
        (el.getAttribute('aria-labelledby')
          ? (document.getElementById(el.getAttribute('aria-labelledby') ?? '')?.textContent ?? '')
          : ''),
    }));
  const live = Array.from(
    document.querySelectorAll('[aria-live],[role=status],[role=alert],[role=log],output'),
  ).map((el) => ({
    el: describe(el),
    kind: el.getAttribute('role') ?? `aria-live=${el.getAttribute('aria-live')}`,
    text: (el.textContent ?? '').trim().slice(0, 80),
  }));

  // Text smaller than 12 px at the current root size.
  const smallText: DomAudit['smallText'] = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement;
    if (!parent || !(node.textContent ?? '').trim() || !isVisible(parent) || inMap(parent))
      continue;
    const px = parseFloat(getComputedStyle(parent).fontSize);
    if (px < 12) smallText.push({ el: describe(parent), px });
  }

  // Text contrast, measured here as well as by axe (axe leaves much of it "needs review").
  const parseColor = (css: string): [number, number, number, number] | null => {
    const srgb = css.match(/color\(srgb ([\d.]+) ([\d.]+) ([\d.]+)(?: \/ ([\d.]+))?/);
    if (srgb) {
      return [
        Number(srgb[1]) * 255,
        Number(srgb[2]) * 255,
        Number(srgb[3]) * 255,
        srgb[4] === undefined ? 1 : Number(srgb[4]),
      ];
    }
    const m = css.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?/);
    return m
      ? [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])]
      : null;
  };
  const channel = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const luminance = (c: number[]) =>
    0.2126 * channel(c[0]!) + 0.7152 * channel(c[1]!) + 0.0722 * channel(c[2]!);
  const flatBackground = (from: Element | null): [number, number, number] | null => {
    const layers: [number, number, number, number][] = [];
    for (let n = from; n; n = n.parentElement) {
      const cs = getComputedStyle(n);
      if (cs.backgroundImage !== 'none') return null; // a gradient or an image: not a flat colour
      const c = parseColor(cs.backgroundColor);
      if (c && c[3] > 0) {
        layers.push(c);
        if (c[3] >= 1) break;
      }
    }
    let rgb: [number, number, number] = [255, 255, 255];
    for (const c of layers.reverse()) {
      rgb = [
        c[0] * c[3] + rgb[0] * (1 - c[3]),
        c[1] * c[3] + rgb[1] * (1 - c[3]),
        c[2] * c[3] + rgb[2] * (1 - c[3]),
      ];
    }
    return rgb;
  };
  const ratioOf = (fg: number[], bg: number[]) => {
    const [hi, lo] = [luminance(fg), luminance(bg)].sort((a, b) => b - a) as [number, number];
    return (hi + 0.05) / (lo + 0.05);
  };
  const lowContrast: DomAudit['lowContrast'] = [];
  const checked = new Set<Element>();
  const walker2 = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker2.nextNode(); node; node = walker2.nextNode()) {
    const el = node.parentElement;
    if (!el || checked.has(el) || !(node.textContent ?? '').trim() || !isVisible(el) || inMap(el))
      continue;
    checked.add(el);
    const cs = getComputedStyle(el);
    const fg = parseColor(cs.color);
    const bg = flatBackground(el);
    if (!fg || !bg) continue;
    let opacity = 1;
    for (let n: Element | null = el; n; n = n.parentElement)
      opacity *= Number(getComputedStyle(n).opacity);
    const blended = [
      fg[0] * fg[3] * opacity + bg[0] * (1 - fg[3] * opacity),
      fg[1] * fg[3] * opacity + bg[1] * (1 - fg[3] * opacity),
      fg[2] * fg[3] * opacity + bg[2] * (1 - fg[3] * opacity),
    ];
    const px = parseFloat(cs.fontSize);
    const bold = Number(cs.fontWeight) >= 700;
    const large = px >= 24 || (px >= 18.66 && bold);
    const ratio = ratioOf(blended, bg);
    if (ratio < (large ? 3 : 4.5)) {
      lowContrast.push({
        el: describe(el),
        ratio: Math.round(ratio * 100) / 100,
        fg: blended.map(Math.round).join(','),
        bg: bg.map(Math.round).join(','),
        px,
        kind: 'text',
      });
    }
  }
  for (const input of Array.from(
    document.querySelectorAll<HTMLInputElement>('input[placeholder],textarea[placeholder]'),
  )) {
    if (!isVisible(input) || input.value) continue;
    const ph = getComputedStyle(input, '::placeholder');
    const fg = parseColor(ph.color);
    const bg = flatBackground(input);
    if (!fg || !bg) continue;
    const ratio = ratioOf([fg[0], fg[1], fg[2]], bg);
    if (ratio < 4.5) {
      lowContrast.push({
        el: describe(input),
        ratio: Math.round(ratio * 100) / 100,
        fg: fg.slice(0, 3).map(Math.round).join(','),
        bg: bg.map(Math.round).join(','),
        px: parseFloat(getComputedStyle(input).fontSize),
        kind: 'placeholder',
      });
    }
  }

  const animations = document
    .getAnimations()
    .filter((a) => a.playState === 'running')
    .map((a) => {
      const timing = a.effect?.getTiming();
      const target = (a.effect as KeyframeEffect | null)?.target;
      return {
        name:
          (a as CSSAnimation).animationName ??
          ((a as CSSTransition).transitionProperty
            ? `transition:${(a as CSSTransition).transitionProperty}`
            : 'script'),
        target: target ? describe(target) : '',
        durationMs: Number(timing?.duration ?? 0),
        iterations: String(timing?.iterations),
      };
    })
    .filter((a) => a.durationMs > 0 || a.iterations === 'Infinity');

  const w = window as unknown as { __liveLog?: DomAudit['liveLog'] };
  const active = document.activeElement;
  return {
    title: document.title,
    lang: document.documentElement.lang,
    viewportMeta: document.querySelector('meta[name=viewport]')?.getAttribute('content') ?? '',
    rootFontPx: parseFloat(getComputedStyle(document.documentElement).fontSize),
    docOverflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    scrollersX,
    offscreen: offscreen.slice(0, 12),
    clipped: clipped.slice(0, 20),
    targets: {
      total: candidates.length,
      small,
      obscured,
      unreachable: [],
    },
    headings,
    landmarks,
    live,
    liveLog: (w.__liveLog ?? []).slice(-30),
    smallText: smallText.slice(0, 10),
    lowContrast: lowContrast.slice(0, 15),
    activeElement: active && active !== document.body ? describe(active) : 'body',
    mapLabels: Array.from(document.querySelectorAll('canvas.maplibregl-canvas')).map(
      (c) =>
        `${c.getAttribute('role') ?? 'no-role'} | ${c.getAttribute('aria-label') ?? 'no-label'} | tabindex=${c.getAttribute('tabindex')}`,
    ),
    animations,
  };
}

interface Stop {
  i: number;
  el: string;
  name: string;
  tag: string;
  rect: { x: number; y: number; w: number; h: number };
  inView: boolean;
  focusVisible: boolean;
  ring: string;
  ringContrast: number | null;
  obscuredBy: string | null;
}

/** What is focused now, and how it shows. Serialised into the page. */
function focusInfo(index: number): Stop & { seen: boolean } {
  const el = document.activeElement as HTMLElement | null;
  const empty = {
    i: index,
    el: 'body',
    name: '',
    tag: 'body',
    rect: { x: 0, y: 0, w: 0, h: 0 },
    inView: false,
    focusVisible: false,
    ring: 'none',
    ringContrast: null,
    obscuredBy: null,
    seen: false,
  };
  if (!el || el === document.body) return empty;
  const text = (
    el.getAttribute('aria-label') ??
    (el instanceof HTMLInputElement ? el.labels?.[0]?.textContent : null) ??
    (el.getAttribute('aria-labelledby')
      ? document.getElementById(el.getAttribute('aria-labelledby') ?? '')?.textContent
      : null) ??
    el.textContent ??
    ''
  )
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, 50);
  const testid = el.dataset.testid ? `[data-testid=${el.dataset.testid}]` : '';
  const r = el.getBoundingClientRect();

  const parse = (css: string): [number, number, number, number] | null => {
    const srgb = css.match(/color\(srgb ([\d.]+) ([\d.]+) ([\d.]+)(?: \/ ([\d.]+))?/);
    if (srgb) {
      return [
        Number(srgb[1]) * 255,
        Number(srgb[2]) * 255,
        Number(srgb[3]) * 255,
        srgb[4] === undefined ? 1 : Number(srgb[4]),
      ];
    }
    const m = css.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?/);
    return m
      ? [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])]
      : null;
  };
  const lum = ([r0, g0, b0]: number[]) => {
    const c = (v: number) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * c(r0!) + 0.7152 * c(g0!) + 0.0722 * c(b0!);
  };
  const background = (from: Element | null): [number, number, number] => {
    for (let n = from; n; n = n.parentElement) {
      const c = parse(getComputedStyle(n).backgroundColor);
      if (c && c[3] > 0.5) return [c[0], c[1], c[2]];
    }
    return [255, 255, 255];
  };

  // The ring may be on the element or on a child (the tab bar draws it on its pill).
  const labelHost = el instanceof HTMLInputElement ? el.closest('label') : null;
  const base = (labelHost ?? el) as HTMLElement;
  const pool = [base, ...Array.from(base.querySelectorAll<HTMLElement>('*')).slice(0, 6)];
  let ring = 'none';
  let ringContrast: number | null = null;
  for (const node of pool) {
    const s = getComputedStyle(node);
    if (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0) {
      ring = `outline ${s.outlineWidth} ${s.outlineStyle} ${s.outlineColor} offset ${s.outlineOffset}${node === base ? (labelHost ? ' (on label)' : '') : ' (on child)'}`;
      const c = parse(s.outlineColor);
      if (c) {
        const bg = background(node.parentElement);
        const [hi, lo] = [lum(c), lum(bg)].sort((a, b) => b - a) as [number, number];
        ringContrast = Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100;
      }
      break;
    }
    if (s.boxShadow !== 'none' && node === base && /0px 0px 0px [2-9]px/.test(s.boxShadow)) {
      ring = `box-shadow ${s.boxShadow}`;
      break;
    }
  }
  const cx = r.left + r.width / 2;
  const cy = r.top + r.height / 2;
  const hit = document.elementFromPoint(cx, cy);
  const obscuredBy =
    hit && !(el === hit || el.contains(hit) || hit.contains(el))
      ? `${hit.tagName.toLowerCase()}${(hit as HTMLElement).dataset?.testid ? `[data-testid=${(hit as HTMLElement).dataset.testid}]` : ''}`
      : null;
  const seen = el.dataset.a11yStop !== undefined;
  if (!seen) el.dataset.a11yStop = String(index);
  return {
    i: index,
    el: `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}${testid}`,
    name: text,
    tag: el.tagName.toLowerCase(),
    rect: {
      x: Math.round(r.x),
      y: Math.round(r.y),
      w: Math.round(r.width),
      h: Math.round(r.height),
    },
    inView:
      r.top >= -1 &&
      r.left >= -1 &&
      r.bottom <= window.innerHeight + 1 &&
      r.right <= document.documentElement.clientWidth + 1,
    focusVisible: el.matches(':focus-visible'),
    ring,
    ringContrast,
    obscuredBy,
    seen,
  };
}

interface KeyboardAudit {
  stops: Stop[];
  cycled: boolean;
  stuckAt: string | null;
  unreachable: string[];
}

/** Presses Tab through the page: the focus order, the ring on each stop, and what Tab never reaches. */
async function keyboardWalk(page: Page, max = 40): Promise<KeyboardAudit> {
  await page.bringToFront();
  await page.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur();
    // Put the "sequential focus navigation starting point" back at the top of the document.
    const start = document.createElement('span');
    start.tabIndex = -1;
    document.body.prepend(start);
    start.focus();
    start.remove();
    document
      .querySelectorAll('[data-a11y-stop]')
      .forEach((el) => el.removeAttribute('data-a11y-stop'));
    window.scrollTo(0, 0);
  });
  const stops: Stop[] = [];
  let cycled = false;
  let stuckAt: string | null = null;
  for (let i = 0; i < max; i++) {
    await page.keyboard.press('Tab');
    const info = await page.evaluate(focusInfo, i);
    if (info.seen) {
      cycled = true;
      break;
    }
    if (info.tag === 'body') {
      cycled = true; // left the document (to the browser UI)
      break;
    }
    if (stops.at(-1)?.el === info.el && stops.at(-1)?.name === info.name) {
      stuckAt = info.el;
      break;
    }
    stops.push(info);
  }
  const unreachable = await page.evaluate(() => {
    const reached = new Set(
      Array.from(document.querySelectorAll('[data-a11y-stop]')).map((el) => el),
    );
    const visible = (el: Element) => {
      const s = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return (
        s.display !== 'none' &&
        s.visibility !== 'hidden' &&
        r.width > 0 &&
        r.height > 0 &&
        !el.closest('[inert],[aria-hidden="true"],[hidden],.sr-only,.maplibregl-map')
      );
    };
    return Array.from(
      document.querySelectorAll<HTMLElement>(
        'a[href],button:not([disabled]),input:not([type=hidden]):not([disabled]),select,textarea,[role=button],[tabindex="0"]',
      ),
    )
      .filter((el) => visible(el) && !reached.has(el))
      .filter((el) => !(el instanceof HTMLInputElement && el.type === 'radio')) // a radio group is one Tab stop
      .filter((el) => el.getAttribute('role') !== 'radio')
      .filter((el) => el.getAttribute('aria-disabled') !== 'true')
      .map(
        (el) =>
          `${el.tagName.toLowerCase()}${el.dataset.testid ? `[data-testid=${el.dataset.testid}]` : ''} "${(el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 30)}"`,
      )
      .slice(0, 12);
  });
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  return { stops, cycled, stuckAt, unreachable };
}

/** A modal dialog: focus goes in, Tab stays in, Escape closes, focus comes back. */
async function dialogProbe(page: Page, dialog = '[role=alertdialog],[role=dialog]') {
  const result: Record<string, unknown> = {};
  const inside = () =>
    page.evaluate((sel) => Boolean(document.activeElement?.closest(sel)), dialog);
  result.focusInsideOnOpen = await inside();
  result.initialFocus = await page.evaluate(() =>
    (document.activeElement?.textContent ?? document.activeElement?.tagName ?? '').slice(0, 40),
  );
  const names = await page.evaluate((sel) => {
    const d = document.querySelector(sel);
    return {
      role: d?.getAttribute('role'),
      label: d?.getAttribute('aria-label'),
      labelledby: d?.getAttribute('aria-labelledby'),
      modal: d?.getAttribute('aria-modal'),
    };
  }, dialog);
  result.dialog = names;
  let escaped = false;
  for (let i = 0; i < 8; i++) {
    await page.keyboard.press('Tab');
    if (!(await inside())) escaped = true;
  }
  result.tabEscapedDialog = escaped;
  await page.keyboard.press('Shift+Tab');
  result.shiftTabInside = await inside();
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  result.closedOnEscape = (await page.locator(dialog).count()) === 0;
  result.focusAfterClose = await page.evaluate(() => {
    const a = document.activeElement;
    return a && a !== document.body
      ? `${a.tagName.toLowerCase()} "${(a.getAttribute('aria-label') ?? a.textContent ?? '').trim().slice(0, 30)}"`
      : 'body';
  });
  return result;
}

// -- shared page helpers ------------------------------------------------------------------------

/** Records changes inside live regions, and live regions inserted with their text already in them. */
async function installLiveLog(page: Page) {
  await page.addInitScript(() => {
    const log: { kind: string; el: string; text: string }[] = [];
    (window as unknown as { __liveLog: typeof log }).__liveLog = log;
    const live = '[aria-live],[role=status],[role=alert],[role=log],output';
    const name = (el: Element) =>
      `${el.tagName.toLowerCase()}${(el as HTMLElement).dataset?.testid ? `[data-testid=${(el as HTMLElement).dataset.testid}]` : ''}${el.getAttribute('role') ? `[role=${el.getAttribute('role')}]` : ''}`;
    new MutationObserver((records) => {
      for (const rec of records) {
        for (const node of Array.from(rec.addedNodes)) {
          if (!(node instanceof Element)) {
            const host = (node.parentElement ?? null)?.closest(live);
            if (host && (node.textContent ?? '').trim()) {
              log.push({
                kind: 'text-added',
                el: name(host),
                text: (node.textContent ?? '').trim().slice(0, 70),
              });
            }
            continue;
          }
          const regions = [node, ...Array.from(node.querySelectorAll(live))].filter((n) =>
            n.matches(live),
          );
          for (const region of regions) {
            if ((region.textContent ?? '').trim()) {
              log.push({
                kind: 'region-inserted-with-text',
                el: name(region),
                text: (region.textContent ?? '').trim().slice(0, 70),
              });
            }
          }
          const host = node.parentElement?.closest(live);
          if (host && !node.matches(live) && (node.textContent ?? '').trim()) {
            log.push({
              kind: 'text-added',
              el: name(host),
              text: (node.textContent ?? '').trim().slice(0, 70),
            });
          }
        }
        if (rec.type === 'characterData') {
          const host = rec.target.parentElement?.closest(live);
          if (host) {
            log.push({
              kind: 'text-changed',
              el: name(host),
              text: (rec.target.textContent ?? '').trim().slice(0, 70),
            });
          }
        }
      }
    }).observe(document, { childList: true, subtree: true, characterData: true });
  });
}

/** Raw IndexedDB writes, once the app has created its database (the way the J3/J4 specs seed). */
async function seedDb(
  page: Page,
  data: { walks?: unknown[]; loops?: unknown[]; favourites?: unknown[]; places?: unknown[] },
) {
  await page.goto('/');
  await page.evaluate(async (rows) => {
    for (let i = 0; i < 100; i++) {
      // Schema 3 or later: the places table exists (T36).
      if ((await indexedDB.databases()).some((d) => d.name === 'offlead' && (d.version ?? 0) >= 3))
        break;
      await new Promise((r) => setTimeout(r, 50));
    }
    await new Promise<void>((resolve, reject) => {
      const open = indexedDB.open('offlead');
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const h = open.result;
        const stores = ['walks', 'loops', 'favourites', 'parksSeen', 'places'];
        const tx = h.transaction(stores, 'readwrite');
        for (const s of stores) tx.objectStore(s).clear();
        // A draft is stored with `recording: 1` (the indexed form of `true`, schema v2).
        for (const w of rows.walks ?? [])
          tx.objectStore('walks').put(
            (w as { recording?: unknown }).recording === true
              ? { ...(w as object), recording: 1 }
              : w,
          );
        for (const p of rows.places ?? []) tx.objectStore('places').put(p);
        for (const l of rows.loops ?? []) tx.objectStore('loops').put(l);
        for (const f of rows.favourites ?? []) tx.objectStore('favourites').put(f);
        tx.oncomplete = () => {
          h.close();
          resolve();
        };
        tx.onerror = () => reject(tx.error);
      };
    });
  }, data);
}

const heading1 = (page: Page, name?: string | RegExp) =>
  page.getByRole('heading', { level: 1, ...(name ? { name } : {}) });

const CORS = { 'access-control-allow-origin': '*' };
const json = (status: number, body: unknown) => ({
  status,
  contentType: 'application/json',
  headers: CORS,
  body: JSON.stringify(body),
});

// -- walking-screen helpers (the J2 spec's, trimmed) -----------------------------------------------

const loop = makeLoops({
  goal: { kind: 'time', minutes: 20 },
  start: LONDON_START,
  startSource: 'gps',
})[0]!;
const line: Line = decodePolyline(loop.geometry);
const walk = syntheticWalk(line, { startT: T0 + 5_000, speedMps: 1.9, seed: 7 });
const START_FIX: Fix = { ...walk.fixes[0]!, t: T0, accuracy: 5 };

async function openWalking(page: Page) {
  await page.goto('/');
  await page.evaluate(
    ({ loop: l, first, path: p }) => {
      window.__geo.set(first);
      const state = { usr: { loopId: l.id, loop: l }, key: `a11y-${Math.random()}`, idx: 1 };
      history.pushState(state, '', p);
      window.dispatchEvent(new PopStateEvent('popstate', { state }));
    },
    { loop, first: START_FIX, path: WALKING_PATH },
  );
  await expect(page.getByTestId('walking-screen')).toHaveAttribute('data-status', 'recording');
}

async function emitNow(page: Page, fix: { lat: number; lng: number; accuracy: number }) {
  await page.evaluate((f) => window.__geo.emit({ ...f, t: Date.now() }), fix);
}

/** A few good fixes along the loop, a second apart on the page's own clock. */
async function walkAFew(page: Page, count = 8) {
  for (const fix of walk.fixes.slice(0, count)) {
    await page.clock.runFor(1000);
    await emitNow(page, { lat: fix.lat, lng: fix.lng, accuracy: 5 });
  }
  await expect(page.getByTestId('walking-screen')).toHaveAttribute('data-progress-phase', /./);
}

/** Walks away from the loop at 1.9 m/s (the vertex furthest from its centre, outwards). */
async function walkOffRoute(page: Page, seconds: number) {
  const cx = line.reduce((s, p) => s + p[0], 0) / line.length;
  const cy = line.reduce((s, p) => s + p[1], 0) / line.length;
  const far = line.reduce((best, p) =>
    Math.hypot(p[0] - cx, p[1] - cy) > Math.hypot(best[0] - cx, best[1] - cy) ? p : best,
  );
  const mPerDegLat = 111_320;
  const mPerDegLng = 111_320 * Math.cos((far[1] * Math.PI) / 180);
  const dx =
    ((far[0] - cx) * mPerDegLng) /
    Math.hypot((far[0] - cx) * mPerDegLng, (far[1] - cy) * mPerDegLat);
  const dy =
    ((far[1] - cy) * mPerDegLat) /
    Math.hypot((far[0] - cx) * mPerDegLng, (far[1] - cy) * mPerDegLat);
  await page.clock.runFor(1000);
  await emitNow(page, { lat: far[1], lng: far[0], accuracy: 5 });
  for (let s = 1; s <= seconds; s++) {
    await page.clock.runFor(1000);
    const m = 1.9 * s;
    await emitNow(page, {
      lat: far[1] + (dy * m) / mPerDegLat,
      lng: far[0] + (dx * m) / mPerDegLng,
      accuracy: 5,
    });
  }
}

// -- the states ----------------------------------------------------------------------------------

interface AuditState {
  id: string;
  screen: string;
  title: string;
  /** Default: location allowed, a London fix. */
  geo?: 'granted' | 'none';
  /** Start the context with reduced motion (the heavy live-map states), the matrix turns it off again. */
  reducedStart?: boolean;
  /** Skip the desktop width (states that are the same there). */
  mobileOnly?: boolean;
  /** A first visit: the intro has not been seen (every other state is a return visit). */
  firstVisit?: boolean;
  setup?: (page: Page) => Promise<void>;
  open: (page: Page) => Promise<void>;
  probe?: (page: Page) => Promise<Record<string, unknown>>;
}

const T = {
  goal: {
    steps: 'Steps',
    custom: 'Custom',
    customGo: 'Find loops',
    allow: 'Use my location',
    postcodeInstead: 'Type a postcode instead',
  },
};

const goalChip = (page: Page, name: string) => page.getByRole('radio', { name, exact: true });

async function goalOpen(page: Page) {
  await page.goto('/');
  await expect(heading1(page)).toBeVisible();
}

const goalStates: AuditState[] = [
  {
    id: 'goal-initial',
    screen: 'Walk (goal)',
    title: 'Goal screen, first open',
    open: goalOpen,
  },
  {
    id: 'goal-steps',
    screen: 'Walk (goal)',
    title: 'Steps selected',
    open: async (page) => {
      await goalOpen(page);
      await goalChip(page, T.goal.steps).check({ force: true });
      await expect(page.getByRole('radio', { name: '8,000 steps' })).toBeVisible();
    },
  },
  {
    id: 'goal-custom',
    screen: 'Walk (goal)',
    title: 'Custom length field open',
    open: async (page) => {
      await goalOpen(page);
      await goalChip(page, T.goal.custom).click();
      await expect(page.getByRole('textbox', { name: 'Minutes' })).toBeVisible();
    },
  },
  {
    id: 'goal-custom-error',
    screen: 'Walk (goal)',
    title: 'Custom length, invalid value',
    open: async (page) => {
      await goalOpen(page);
      await goalChip(page, T.goal.custom).click();
      await page.getByRole('textbox', { name: 'Minutes' }).fill('500');
      await page.getByRole('button', { name: T.goal.customGo }).click();
      await expect(page.getByText('Pick between 5 and 180 minutes.')).toBeVisible();
    },
  },
  {
    id: 'goal-explainer',
    screen: 'Walk (start point)',
    title: 'Location explainer, before the permission prompt',
    geo: 'none',
    open: async (page) => {
      await goalOpen(page);
      await goalChip(page, '20 min').click();
      await expect(
        page.getByRole('heading', { name: 'Where are you starting from?' }),
      ).toBeVisible();
    },
    probe: async (page) => ({
      focusOnOpen: await page.evaluate(
        () => document.activeElement?.textContent?.trim().slice(0, 40) ?? 'body',
      ),
    }),
  },
  {
    id: 'goal-locating',
    screen: 'Walk (start point)',
    title: 'Finding where you are (a fix that never arrives)',
    setup: async (page) => {
      await page.addInitScript(() => {
        Object.defineProperty(navigator, 'geolocation', {
          value: { getCurrentPosition() {}, watchPosition: () => 1, clearWatch() {} },
          configurable: true,
        });
      });
    },
    open: async (page) => {
      await goalOpen(page);
      await goalChip(page, '20 min').click();
      await expect(page.getByText('Finding where you are…')).toBeVisible();
    },
  },
  {
    id: 'goal-location-refused',
    screen: 'Walk (start point)',
    title: 'Location refused: postcode field',
    geo: 'none',
    open: async (page) => {
      await goalOpen(page);
      await goalChip(page, '20 min').click();
      await page.getByRole('button', { name: T.goal.allow }).click();
      await expect(
        page.getByText("No problem. Type a postcode and we'll start from there."),
      ).toBeVisible();
    },
    probe: async (page) => ({
      focusOnOpen: await page.evaluate(
        () =>
          `${document.activeElement?.tagName} ${document.activeElement?.getAttribute('aria-label') ?? ''}`,
      ),
    }),
  },
  {
    id: 'goal-location-off',
    screen: 'Walk (start point)',
    title: 'Location unavailable / off (the web cannot tell them apart)',
    setup: async (page) => {
      await page.addInitScript(() => {
        Object.defineProperty(navigator, 'geolocation', {
          value: {
            getCurrentPosition(_ok: unknown, err: (e: unknown) => void) {
              setTimeout(
                () =>
                  err({
                    code: 2,
                    message: 'unavailable',
                    PERMISSION_DENIED: 1,
                    POSITION_UNAVAILABLE: 2,
                    TIMEOUT: 3,
                  }),
                50,
              );
            },
            watchPosition: () => 1,
            clearWatch() {},
          },
          configurable: true,
        });
      });
    },
    open: async (page) => {
      await goalOpen(page);
      await goalChip(page, '20 min').click();
      await expect(
        page.getByText("We couldn't find you just now.", { exact: false }),
      ).toBeVisible();
    },
  },
  {
    id: 'goal-postcode-error',
    screen: 'Walk (start point)',
    title: 'Postcode, invalid answer',
    geo: 'none',
    setup: async (page) => {
      // ZZ is no postcode area: refused without a request, or (no built data) on a 404.
      await routePostcodeFiles(page);
    },
    open: async (page) => {
      await goalOpen(page);
      await goalChip(page, '20 min').click();
      await page.getByRole('button', { name: T.goal.postcodeInstead }).click();
      await page.getByRole('textbox', { name: 'Postcode' }).fill('ZZ9 9ZZ');
      await page.getByRole('button', { name: 'Find loops' }).click();
      await expect(
        page.getByText("That doesn't look like a UK postcode.", { exact: false }),
      ).toBeVisible();
    },
  },
  {
    id: 'goal-postcode-loading',
    screen: 'Walk (start point)',
    title: 'Postcode lookup in flight (the busy button)',
    geo: 'none',
    setup: async (page) => {
      await page.route(POSTCODE_FILES, () => new Promise(() => undefined));
    },
    open: async (page) => {
      await goalOpen(page);
      await goalChip(page, '20 min').click();
      await page.getByRole('button', { name: T.goal.postcodeInstead }).click();
      await page.getByRole('textbox', { name: 'Postcode' }).fill('SW4 0AA');
      await page.getByRole('button', { name: 'Find loops' }).click();
      await expect(page.getByRole('progressbar', { name: 'Loading' })).toBeAttached();
    },
  },
];

// Loops (the fake hook, `?state=`), reached by the real chip.
const LOOPS_STATES = [
  'loading',
  'ready',
  'partial',
  'partial-one',
  'none',
  'offline',
  'busy',
  'error',
] as const;
const loopsScreen = (page: Page) => page.getByTestId('loop-options');

async function loopsOpen(page: Page, state: string, expectState: string) {
  await page.goto(`/?state=${state}`);
  await goalChip(page, '40 min').click();
  await expect(page).toHaveURL(/\/loops$/);
  await expect(loopsScreen(page)).toHaveAttribute('data-loops-state', expectState);
  if (expectState === 'ready' || expectState === 'partial') {
    await expect(page.getByTestId('loop-card').first()).toBeVisible();
    await expect(page.getByTestId('walk-map')).toHaveAttribute('data-route-state', 'drawn', {
      timeout: 20_000,
    });
  }
  await expect(page.getByTestId('walk-map')).toHaveAttribute('data-map-loaded', 'true', {
    timeout: 20_000,
  });
}

const loopsStates: AuditState[] = [
  ...LOOPS_STATES.map<AuditState>((s) => ({
    id: `loops-${s}`,
    screen: 'Loops',
    title: `Loops screen: ${s}`,
    open: (page) => loopsOpen(page, s, s === 'partial-one' ? 'partial' : s),
  })),
  {
    id: 'loops-shuffle-busy',
    screen: 'Loops',
    title: 'Loops: a shuffle came back busy, loops kept, try again counting down',
    open: async (page) => {
      await loopsOpen(page, 'shuffle-busy', 'ready');
      await page.getByRole('button', { name: 'Shuffle' }).click();
      await expect(loopsScreen(page)).toHaveAttribute('data-holding', 'true', { timeout: 10_000 });
    },
  },
  {
    id: 'loops-full-sheet',
    screen: 'Loops',
    title: 'Loops: sheet at the full snap, "About this loop"',
    open: async (page) => {
      await loopsOpen(page, 'ready', 'ready');
      const handle = page.getByTestId('sheet-handle');
      if (await handle.count()) {
        await handle.click();
        await expect(page.getByTestId('sheet')).toHaveAttribute('data-snap', 'full');
      }
    },
  },
  {
    id: 'loops-peek-sheet',
    screen: 'Loops',
    title: 'Loops: sheet at the peek snap (body inert)',
    mobileOnly: true,
    open: async (page) => {
      await loopsOpen(page, 'ready', 'ready');
      await page.getByTestId('sheet-handle').focus();
      await page.keyboard.press('ArrowDown');
      await expect(page.getByTestId('sheet')).toHaveAttribute('data-snap', 'peek');
    },
  },
  {
    id: 'loops-credits-open',
    screen: 'Loops',
    title: 'Loops: map credits panel open',
    open: async (page) => {
      await loopsOpen(page, 'ready', 'ready');
      const button = page.getByTestId('credits-button').first();
      if (await button.isVisible()) await button.click();
    },
  },
  {
    id: 'loops-recentre',
    screen: 'Loops',
    title: 'Loops: map panned away, Re-centre on this loop shown',
    mobileOnly: true,
    open: async (page) => {
      await loopsOpen(page, 'ready', 'ready');
      const box = (await page.getByTestId('walk-map').boundingBox())!;
      for (let i = 0; i < 3; i++) {
        await page.mouse.move(box.x + 40, box.y + 100);
        await page.mouse.down();
        await page.mouse.move(box.x + box.width - 40, box.y + 100, { steps: 8 });
        await page.mouse.up();
      }
      await expect(page.getByRole('button', { name: 'Re-centre on this loop' })).toBeVisible({
        timeout: 8000,
      });
    },
  },
];

loopsStates.push({
  id: 'loops-map-failed',
  screen: 'Loops',
  title: 'Loops: the map chunk failed to load (map error with Try again)',
  setup: async (page) => {
    await page.route(/\/lib\/map\/WalkMap\.tsx/, (route) => route.abort());
  },
  open: async (page) => {
    await page.goto('/?state=ready');
    await goalChip(page, '40 min').click();
    await expect(page.getByTestId('walk-map-error')).toBeVisible({ timeout: 15_000 });
  },
});

// Walking: the fake clock and fake geolocation of the J2 spec.
const walkingSetup = async (page: Page) => {
  await installFakeGeolocation(page);
  await page.clock.install({ time: T0 });
};

const walkingStates: AuditState[] = [
  {
    id: 'walking-waiting-gps',
    screen: 'Walking',
    title: 'Walking: recording started, waiting for the first fix (screen-on notice)',
    reducedStart: true,
    setup: walkingSetup,
    open: async (page) => {
      await openWalking(page);
      await expect(page.getByTestId('walk-status'))
        .toHaveText('Looking for your location…', { timeout: 10_000 })
        .catch(() => undefined);
    },
  },
  {
    id: 'walking-recording',
    screen: 'Walking',
    title: 'Walking: recording, on route',
    reducedStart: true,
    setup: walkingSetup,
    open: async (page) => {
      await openWalking(page);
      await walkAFew(page);
    },
  },
  {
    id: 'walking-paused',
    screen: 'Walking',
    title: 'Walking: paused',
    reducedStart: true,
    setup: walkingSetup,
    open: async (page) => {
      await openWalking(page);
      await walkAFew(page);
      await page.getByRole('button', { name: 'Pause' }).click();
      await expect(page.getByTestId('walking-screen')).toHaveAttribute('data-status', 'paused');
    },
  },
  {
    id: 'walking-gps-weak',
    screen: 'Walking',
    title: 'Walking: "GPS is weak here"',
    reducedStart: true,
    setup: walkingSetup,
    open: async (page) => {
      await openWalking(page);
      await walkAFew(page, 3);
      const here = walk.fixes[0]!;
      for (let i = 0; i < 18; i++) {
        await page.clock.runFor(1000);
        await emitNow(page, { lat: here.lat, lng: here.lng, accuracy: 80 });
      }
      await expect(page.getByTestId('gps-weak')).toBeVisible();
    },
  },
  {
    id: 'walking-off-route-nudge',
    screen: 'Walking',
    title: 'Walking: off route, "Back this way" nudge',
    reducedStart: true,
    setup: walkingSetup,
    open: async (page) => {
      await openWalking(page);
      await walkAFew(page, 4);
      await walkOffRoute(page, 36);
      await expect(page.getByTestId('off-route-nudge')).toBeVisible({ timeout: 10_000 });
    },
  },
  {
    id: 'walking-off-route-offer',
    screen: 'Walking',
    title: 'Walking: far off route, "Find a way home from here" offered',
    reducedStart: true,
    setup: walkingSetup,
    open: async (page) => {
      await openWalking(page);
      await walkAFew(page, 4);
      await walkOffRoute(page, 110);
      await expect(page.getByRole('button', { name: 'Find a way home from here' })).toBeVisible({
        timeout: 10_000,
      });
    },
  },
  {
    id: 'walking-way-home',
    screen: 'Walking',
    title: 'Walking: heading home (way home active, worked out on the phone)',
    reducedStart: true,
    setup: walkingSetup,
    open: async (page) => {
      await openWalking(page);
      await walkAFew(page, 4);
      await walkOffRoute(page, 110);
      await page.getByRole('button', { name: 'Find a way home from here' }).click();
      await expect(page.getByRole('heading', { name: 'Heading home' })).toBeVisible({
        timeout: 10_000,
      });
    },
  },
  {
    id: 'walking-end-confirm',
    screen: 'Walking',
    title: 'Walking: "End early?" confirm dialog',
    reducedStart: true,
    setup: walkingSetup,
    open: async (page) => {
      await openWalking(page);
      await walkAFew(page);
      await page.getByRole('button', { name: 'End walk' }).click();
      await expect(page.getByTestId('confirm-dialog')).toBeVisible();
    },
    probe: (page) => dialogProbe(page),
  },
  {
    id: 'walking-recentre',
    screen: 'Walking',
    title: 'Walking: map panned away, Centre on me shown',
    reducedStart: true,
    setup: walkingSetup,
    open: async (page) => {
      await openWalking(page);
      await walkAFew(page);
      const box = (await page.getByTestId('walk-map').boundingBox())!;
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2 + 40, { steps: 4 });
      await page.mouse.up();
      await expect(page.getByTestId('recentre')).toBeVisible();
    },
  },
  {
    id: 'walking-location-denied',
    screen: 'Walking',
    title: 'Walking: location refused when starting (full-screen failure)',
    geo: 'none',
    reducedStart: true,
    setup: walkingSetup,
    open: async (page) => {
      await page.goto('/');
      await page.evaluate(
        ({ loop: l, path: p }) => {
          window.__geo.deny();
          const state = { usr: { loopId: l.id, loop: l }, key: `a11y-${Math.random()}`, idx: 1 };
          history.pushState(state, '', p);
          window.dispatchEvent(new PopStateEvent('popstate', { state }));
        },
        { loop, path: WALKING_PATH },
      );
      await expect(page.getByTestId('walking-failed')).toBeVisible();
    },
  },
  {
    id: 'walking-location-lost',
    screen: 'Walking',
    title: 'Walking: location switched off mid-walk, "We paused your walk" (alert banner)',
    reducedStart: true,
    setup: walkingSetup,
    open: async (page) => {
      await page.goto('/');
      await page.evaluate(
        ({ loop: l, path: p }) => {
          window.__geo.deny();
          const state = { usr: { loopId: l.id, loop: l }, key: `a11y-${Math.random()}`, idx: 1 };
          history.pushState(state, '', p);
          window.dispatchEvent(new PopStateEvent('popstate', { state }));
        },
        { loop, path: WALKING_PATH },
      );
      await expect(page.getByTestId('location-lost')).toBeVisible();
    },
  },
  {
    id: 'walking-recovery',
    screen: 'Walking (recovery)',
    title: 'Recovery: "Resume or save your walk?"',
    geo: 'none',
    open: async (page) => {
      await seedDb(page, {
        walks: [fixtureDraft('a11y-draft', { fraction: 0.45 })],
        loops: [fixtureLoop],
      });
      await page.goto('/');
      await expect(page.getByTestId('recovery-prompt')).toBeVisible({ timeout: 15_000 });
    },
  },
  {
    id: 'walking-recovery-discard',
    screen: 'Walking (recovery)',
    title: 'Recovery: "Delete this walk?" confirm dialog',
    geo: 'none',
    open: async (page) => {
      await seedDb(page, {
        walks: [fixtureDraft('a11y-draft', { fraction: 0.45 })],
        loops: [fixtureLoop],
      });
      await page.goto('/');
      await expect(page.getByTestId('recovery-prompt')).toBeVisible({ timeout: 15_000 });
      await page.getByRole('button', { name: /delete/i }).click();
      await expect(page.getByTestId('confirm-dialog')).toBeVisible();
    },
    probe: (page) => dialogProbe(page),
  },
];

// Summary.
const PARK = 'osm:w4710066';
const longWalk = {
  ...fixtureFinished('a11y-long', { durationSec: 41 * 60 }),
  parksPassed: [PARK],
  newParks: [PARK],
};
const shortWalk = fixtureFinished('a11y-short', { durationSec: 3 * 60 });
const freeWalk = fixtureFinished('a11y-free', { durationSec: 25 * 60, loopId: null });

const summaryReady = async (page: Page) => {
  await expect(heading1(page, 'Walk done')).toBeVisible();
  await page.waitForTimeout(1500); // the count-up (600 ms) and the confetti's start
};
const summaryStates: AuditState[] = [
  {
    id: 'summary-ready',
    screen: 'Summary',
    title: 'Summary of a finished loop walk, with the off-lead question',
    geo: 'none',
    open: async (page) => {
      await seedDb(page, { walks: [longWalk], loops: [fixtureLoop] });
      await page.goto('/walk/summary/a11y-long');
      await summaryReady(page);
      await expect(page.getByTestId('off-lead-question')).toBeVisible();
    },
  },
  {
    id: 'summary-offlead-thanked',
    screen: 'Summary',
    title: 'Summary: off-lead answer sent, thanks',
    geo: 'none',
    setup: async (page) => {
      await page.route('**/reports', (route) =>
        route.fulfill(json(201, { parkId: PARK, yes: 3, no: 0, unsure: 1 })),
      );
    },
    open: async (page) => {
      await seedDb(page, { walks: [longWalk], loops: [fixtureLoop] });
      await page.goto('/walk/summary/a11y-long');
      await summaryReady(page);
      await page.getByRole('button', { name: 'Yes' }).click();
      await expect(page.getByTestId('report-thanks')).toBeVisible();
    },
  },
  {
    id: 'summary-offlead-failed',
    screen: 'Summary',
    title: 'Summary: off-lead answer failed to send',
    geo: 'none',
    setup: async (page) => {
      await page.route('**/reports', (route) => route.fulfill(json(500, { error: 'boom' })));
    },
    open: async (page) => {
      await seedDb(page, { walks: [longWalk], loops: [fixtureLoop] });
      await page.goto('/walk/summary/a11y-long');
      await summaryReady(page);
      await page.getByRole('button', { name: 'Not sure' }).click();
      await expect(page.getByText(/couldn.t send|try again/i).first()).toBeVisible({
        timeout: 8000,
      });
    },
  },
  {
    id: 'summary-saved',
    screen: 'Summary',
    title: 'Summary: loop saved to favourites',
    geo: 'none',
    open: async (page) => {
      await seedDb(page, { walks: [longWalk], loops: [fixtureLoop] });
      await page.goto('/walk/summary/a11y-long');
      await summaryReady(page);
      await page.getByRole('button', { name: /save/i }).first().click();
      await expect(page.getByRole('status').filter({ hasText: /saved|favourite/i })).toBeVisible({
        timeout: 8000,
      });
    },
  },
  {
    id: 'summary-short-confirm',
    screen: 'Summary',
    title: 'Summary: short walk, "Save anyway?" group',
    geo: 'none',
    open: async (page) => {
      await seedDb(page, { walks: [shortWalk], loops: [fixtureLoop] });
      await page.goto('/walk/summary/a11y-short');
      await summaryReady(page);
      await page.getByRole('button', { name: /save/i }).first().click();
      await expect(page.getByRole('group', { name: /save/i })).toBeVisible();
    },
    probe: async (page) => ({
      focusAfterSavePressed: await page.evaluate(() => {
        const a = document.activeElement;
        return a && a !== document.body
          ? `${a.tagName.toLowerCase()} "${(a.textContent ?? '').trim().slice(0, 30)}"`
          : 'body';
      }),
    }),
  },
  {
    id: 'summary-free-walk',
    screen: 'Summary',
    title: 'Summary: a free walk (no loop, nothing to save)',
    geo: 'none',
    open: async (page) => {
      await seedDb(page, { walks: [freeWalk], loops: [fixtureLoop] });
      await page.goto('/walk/summary/a11y-free');
      await summaryReady(page);
    },
  },
  {
    id: 'summary-missing',
    screen: 'Summary',
    title: 'Summary: walk not found',
    geo: 'none',
    open: async (page) => {
      await page.goto('/walk/summary/does-not-exist');
      await expect(heading1(page)).toBeVisible();
    },
  },
];

// Walks, detail, stats.
const NOW = Date.now();
const DAY = 86_400_000;
const walkRecent = {
  ...fixtureFinished('w-recent', { durationSec: 41 * 60, startT: NOW - 60_000 }),
};
const walkOlder = {
  ...fixtureFinished('w-older', { durationSec: 25 * 60, loopId: null }),
  startedAt: Date.UTC(2026, 7, 3, 7),
};
const walkYesterday = fixtureFinished('w-yday', {
  durationSec: 30 * 60,
  startT: NOW - DAY - 60_000,
});
const favourite = { loopId: fixtureLoop.id, savedAt: NOW - 3 * DAY };

const historyStates: AuditState[] = [
  {
    id: 'walks-empty',
    screen: 'Walks',
    title: 'Walks list, empty',
    geo: 'none',
    open: async (page) => {
      await seedDb(page, {});
      await page.goto('/walks');
      await expect(page.getByText('Your walks will live here.')).toBeVisible();
    },
  },
  {
    id: 'walks-list',
    screen: 'Walks',
    title: 'Walks list with favourites and walks by month',
    geo: 'none',
    open: async (page) => {
      await seedDb(page, {
        walks: [walkRecent, walkYesterday, walkOlder],
        loops: [fixtureLoop],
        favourites: [favourite],
      });
      await page.goto('/walks');
      await expect(page.getByTestId('walk-row').first()).toBeVisible();
    },
  },
  {
    id: 'walks-favourite-unwalked',
    screen: 'Walks',
    title: 'Walks list: a favourite loop not walked yet ("Walk now")',
    geo: 'none',
    open: async (page) => {
      await seedDb(page, { loops: [fixtureLoop], favourites: [favourite] });
      await page.goto('/walks');
      await expect(page.getByTestId('favourite')).toBeVisible();
    },
  },
  {
    id: 'walk-detail',
    screen: 'Walk detail',
    title: 'Walk detail',
    geo: 'none',
    open: async (page) => {
      await seedDb(page, { walks: [walkRecent], loops: [fixtureLoop] });
      await page.goto('/walks/w-recent');
      await expect(page.getByTestId('detail-time')).toBeVisible();
      await page.waitForTimeout(800);
    },
  },
  {
    id: 'walk-detail-delete',
    screen: 'Walk detail',
    title: 'Walk detail: delete confirm dialog',
    geo: 'none',
    open: async (page) => {
      await seedDb(page, { walks: [walkRecent], loops: [fixtureLoop] });
      await page.goto('/walks/w-recent');
      await expect(page.getByTestId('detail-time')).toBeVisible();
      await page.getByRole('button', { name: /delete/i }).click();
      await expect(page.getByRole('alertdialog')).toBeVisible();
    },
    probe: (page) => dialogProbe(page),
  },
  {
    id: 'walk-detail-missing',
    screen: 'Walk detail',
    title: 'Walk detail: not found',
    geo: 'none',
    open: async (page) => {
      await page.goto('/walks/nope');
      await expect(heading1(page)).toBeVisible();
    },
  },
  {
    id: 'stats-empty',
    screen: 'Stats',
    title: 'Stats, empty',
    geo: 'none',
    open: async (page) => {
      await seedDb(page, {});
      await page.goto('/stats');
      await expect(page.getByText('Your stats start with your first walk.')).toBeVisible();
    },
  },
  {
    id: 'stats-data',
    screen: 'Stats',
    title: 'Stats with walks, the all-walks map',
    geo: 'none',
    open: async (page) => {
      await seedDb(page, { walks: [walkRecent, walkYesterday], loops: [fixtureLoop] });
      await page.goto('/stats');
      await expect(page.getByTestId('all-walks-map')).toBeVisible();
      await page.waitForTimeout(1500);
    },
  },
];

// Settings, share, not found.
const miscStates: AuditState[] = [
  {
    id: 'settings-default',
    screen: 'Settings',
    title: 'Settings',
    geo: 'none',
    open: async (page) => {
      await seedDb(page, {});
      await page.goto('/settings');
      await expect(heading1(page, 'Settings')).toBeVisible();
      await page.waitForTimeout(500);
    },
  },
  {
    // B1: the "Offlead is made by" line and the PropaApps mark close Settings and the legal pages.
    id: 'privacy-in-app',
    screen: 'Privacy policy',
    title: 'Privacy policy (the in-app page, ending with the PropaApps mark)',
    geo: 'none',
    open: async (page) => {
      await seedDb(page, {});
      await page.goto('/privacy');
      await expect(heading1(page, 'Privacy policy')).toBeVisible();
      await expect(page.getByRole('img', { name: 'PropaApps' })).toBeVisible();
    },
  },
  {
    id: 'terms-in-app',
    screen: 'Terms of use',
    title: 'Terms of use (the in-app page, ending with the PropaApps mark)',
    geo: 'none',
    open: async (page) => {
      await seedDb(page, {});
      await page.goto('/terms');
      await expect(heading1(page, 'Terms of use')).toBeVisible();
      await expect(page.getByRole('img', { name: 'PropaApps' })).toBeVisible();
    },
  },
  {
    id: 'settings-pace-manual',
    screen: 'Settings',
    title: 'Settings: manual pace with an error',
    geo: 'none',
    open: async (page) => {
      await seedDb(page, {});
      await page.goto('/settings');
      await page.getByText('Manual', { exact: true }).click();
      await page.getByRole('textbox').first().fill('900');
      await page.getByRole('button', { name: /save/i }).click();
      await expect(page.getByText(/Pick \d+ to/).first()).toBeVisible();
    },
  },
  {
    id: 'settings-delete-confirm',
    screen: 'Settings',
    title: 'Settings: "Delete all data?" confirm dialog',
    geo: 'none',
    open: async (page) => {
      await seedDb(page, {});
      await page.goto('/settings');
      await expect(heading1(page, 'Settings')).toBeVisible();
      await page.getByRole('button', { name: 'Delete all data' }).click();
      await expect(page.getByRole('alertdialog')).toBeVisible();
    },
    probe: (page) => dialogProbe(page),
  },
  {
    id: 'settings-delete-done',
    screen: 'Settings',
    title: 'Settings: after Delete all data',
    geo: 'none',
    open: async (page) => {
      await seedDb(page, {});
      await page.goto('/settings');
      await page.getByRole('button', { name: 'Delete all data' }).click();
      await page.getByRole('alertdialog').getByRole('button').nth(1).click();
      await expect(page.getByText(/deleted|gone|cleared|all data/i).last()).toBeVisible({
        timeout: 8000,
      });
    },
    probe: async (page) => ({
      focusAfterDelete: await page.evaluate(() => {
        const a = document.activeElement;
        return a && a !== document.body
          ? `${a.tagName.toLowerCase()} "${(a.textContent ?? '').trim().slice(0, 30)}" disabled=${(a as HTMLButtonElement).disabled}`
          : 'body';
      }),
    }),
  },
  {
    id: 'share-composer',
    screen: 'Share composer',
    title: 'Share composer (dev page: the in-app entry is not wired yet)',
    geo: 'none',
    open: async (page) => {
      await page.goto('/dev/share');
      await expect(page.getByRole('heading', { name: 'Share cards', level: 1 })).toBeVisible();
      await page.waitForSelector('canvas[data-rendered="true"][data-testid="output-sticker-dark"]');
    },
  },
  {
    id: 'not-found',
    screen: 'NotFound',
    title: 'Not found',
    geo: 'none',
    open: async (page) => {
      await page.goto('/no-such-page');
      await expect(heading1(page)).toBeVisible();
    },
  },
];

// -- A1 (2026-10-30): what T34 to T41, the motion pass, S1 and B1 added --------------------------

/** The focused element, as the probes report it. */
const focused = (page: Page) =>
  page.evaluate(() => {
    const a = document.activeElement;
    if (!a || a === document.body) return 'body';
    const hidden = a.closest('[inert],[aria-hidden="true"]') ? ' (in a hidden copy)' : '';
    const name = (a.getAttribute('aria-label') ?? a.textContent ?? '').trim().slice(0, 40);
    return `${a.tagName.toLowerCase()} "${name}"${hidden}`;
  });

const introNext = (page: Page) => page.getByRole('button', { name: 'Next', exact: true });
const introStates: AuditState[] = [
  {
    id: 'intro-what',
    screen: 'Intro (first run)',
    title: 'First run, step 1: what Offlead does',
    firstVisit: true,
    open: async (page) => {
      await page.goto('/');
      await expect(page).toHaveURL(/\/welcome$/);
      await expect(heading1(page, 'Walks that fit your morning')).toBeVisible();
    },
  },
  {
    id: 'intro-privacy',
    screen: 'Intro (first run)',
    title: 'First run, step 2: the privacy line',
    firstVisit: true,
    open: async (page) => {
      await page.goto('/');
      await introNext(page).click();
      await expect(heading1(page, 'Where you are stays with you')).toBeVisible();
    },
    probe: async (page) => ({ focusAfterNext: await focused(page) }),
  },
  {
    id: 'intro-location',
    screen: 'Intro (first run)',
    title: 'First run, step 3: the location explainer',
    firstVisit: true,
    geo: 'none',
    open: async (page) => {
      await page.goto('/');
      await introNext(page).click();
      await introNext(page).click();
      await expect(page.getByRole('button', { name: 'Use my location' })).toBeVisible();
    },
    probe: async (page) => ({ focusAfterNext: await focused(page) }),
  },
];

const loopsReady = (page: Page) => loopsOpen(page, 'ready', 'ready');
const a1LoopsStates: AuditState[] = [
  {
    id: 'loops-options-open',
    screen: 'Loops',
    title: 'Loops: the loop options panel open (T39)',
    open: async (page) => {
      await loopsReady(page);
      await page.getByTestId('loop-modes-toggle').click();
      await expect(page.getByTestId('loop-modes-toggle')).toHaveAttribute('aria-expanded', 'true');
    },
    probe: async (page) => {
      // The panel is open (the open step pressed its button): Tab goes into it, Escape comes back.
      await page.getByTestId('loop-modes-toggle').focus();
      await page.keyboard.press('Tab');
      const firstInPanel = await focused(page);
      await page.keyboard.press('Escape');
      return { firstInPanel, focusAfterEscape: await focused(page) };
    },
  },
  {
    id: 'loops-send-dialog',
    screen: 'Loops',
    title: 'Loops: "Send this loop" dialog (T37)',
    open: async (page) => {
      await loopsReady(page);
      await page.getByTestId('send-loop').click();
      await expect(page.getByTestId('send-loop-panel')).toBeVisible();
    },
    probe: (page) => dialogProbe(page),
  },
];
loopsStates.find((st) => st.id === 'loops-shuffle-busy')!.probe = async (page) => ({
  focusAfterBusyShuffle: await focused(page),
});

const [linkLoop] = makeLoops(LONDON_QUERY);
const LINK = buildLoopLink(linkLoop!, 'http://localhost');
const FRAGMENT = LINK.slice(LINK.indexOf('#'));
const sharedStates: AuditState[] = [
  {
    id: 'shared-loop',
    screen: 'Shared loop (T37)',
    title: 'A loop opened from a link',
    open: async (page) => {
      await page.goto(`/${FRAGMENT}`);
      await expect(page.getByTestId('shared-loop')).toBeVisible();
      await expect(page.getByTestId('walk-map')).toHaveAttribute('data-route-state', 'drawn', {
        timeout: 20_000,
      });
    },
  },
  {
    id: 'shared-loop-problem',
    screen: 'Shared loop (T37)',
    title: "A loop link cut short: That link didn't open",
    open: async (page) => {
      await page.goto(`/${FRAGMENT.slice(0, 30)}`);
      await expect(page.getByTestId('shared-loop-problem')).toBeVisible();
    },
  },
];

// Nearest bin and "Fix the map" (T35): the dog-data pins are built in memory and served locally.
const DATA_PATH = '/__e2e-data__';
const KY = 111_195;
const KX = KY * Math.cos((LONDON_START.lat * Math.PI) / 180);
const nearStart = (x: number, y: number): [number, number] => [
  LONDON_START.lng + x / KX,
  LONDON_START.lat + y / KY,
];
async function stubPins(page: Page, pins: Parameters<typeof buildPinsArchive>[0]) {
  const archives: Record<string, Uint8Array> = {
    'pins-gb.pmtiles': buildPinsArchive(pins),
    'green-gb.pmtiles': buildGreenArchive([]),
  };
  await page.addInitScript(
    ([key, base]) => localStorage.setItem(key as string, base as string),
    [DATA_BASE_STORAGE_KEY, DATA_PATH],
  );
  await page.route(/r2\.cloudflarestorage\.com|\.r2\.dev/, (route) =>
    route.abort('blockedbyclient'),
  );
  await page.route(`**${DATA_PATH}/*.pmtiles`, (route) => {
    const request = route.request();
    const archive = archives[path.basename(new URL(request.url()).pathname)];
    if (!archive) return route.fulfill({ status: 404 });
    const { status, headers, body } = rangeResponse(archive, request.headers()['range']);
    return route.fulfill({ status, headers, body: Buffer.from(body) });
  });
}
async function binOpen(page: Page, status: 'found' | 'none') {
  await openWalking(page);
  await walkAFew(page, 2);
  await page.getByTestId('bin-button').click();
  await expect(page.getByTestId('bin-note')).toHaveAttribute('data-bin-status', status, {
    timeout: 10_000,
  });
}
const binStates: AuditState[] = [
  {
    id: 'walking-bin-found',
    screen: 'Walking',
    title: 'Walking: "Bin" found a dog bin (distance, direction, a line) (T35)',
    reducedStart: true,
    setup: async (page) => {
      await walkingSetup(page);
      await stubPins(page, [{ id: 'osm:n2', type: 'dog_bin', at: nearStart(127, 127) }]);
    },
    open: (page) => binOpen(page, 'found'),
  },
  {
    id: 'walking-bin-none',
    screen: 'Walking',
    title: 'Walking: no bin mapped nearby, "Add one on OpenStreetMap" (T35)',
    reducedStart: true,
    setup: async (page) => {
      await walkingSetup(page);
      await stubPins(page, []);
    },
    open: (page) => binOpen(page, 'none'),
  },
  {
    id: 'walking-credits-fix-map',
    screen: 'Walking',
    title: 'Walking: the map credits with "Fix the map" (T35)',
    reducedStart: true,
    mobileOnly: true,
    setup: walkingSetup,
    open: async (page) => {
      await openWalking(page);
      await walkAFew(page, 2);
      await page.getByTestId('credits-button').first().click();
      await expect(page.getByTestId('fix-map')).toBeVisible();
    },
    probe: async (page) => {
      await page.getByTestId('credits-button').first().focus();
      await page.keyboard.press('Escape');
      await page.getByTestId('credits-button').first().focus();
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('fix-map')).toBeVisible();
      await page.keyboard.press('Escape');
      return { focusAfterEscape: await focused(page) };
    },
  },
  {
    id: 'walking-off-route-dismissed',
    screen: 'Walking',
    title: 'Walking: the offer\'s "Not now" pressed from the keyboard',
    reducedStart: true,
    setup: walkingSetup,
    open: async (page) => {
      await openWalking(page);
      await walkAFew(page, 4);
      await walkOffRoute(page, 110);
      await page.getByRole('button', { name: 'Not now' }).focus();
      await page.keyboard.press('Enter');
      // Still off the route: the card stays, with the arrow, and the offer goes from it.
      await page.clock.runFor(500);
      await expect(page.getByRole('button', { name: 'Find a way home from here' })).toHaveCount(0);
    },
    probe: async (page) => ({ focusAfterNotNow: await focused(page) }),
  },
];
const PLACES = [
  { id: 'a11y-p1', lat: 51.4618, lng: -0.1384, label: 'Good bin', createdAt: NOW - 2 * DAY },
  { id: 'a11y-p2', lat: 51.4605, lng: -0.1402, label: 'Gate sticks', createdAt: NOW - DAY },
];
async function placesOpen(page: Page) {
  await seedDb(page, { places: PLACES });
  await page.goto('/settings');
  await expect(page.getByTestId('places-list')).toBeVisible();
}
async function deletePlace(page: Page) {
  await placesOpen(page);
  await page.getByRole('button', { name: 'Edit Good bin' }).focus();
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Delete place' }).click();
  await page.getByRole('button', { name: 'Delete place' }).click();
  await expect(page.getByTestId('place-dialog')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Edit Good bin' })).toHaveCount(0);
  await page.waitForTimeout(400);
}
const placesStates: AuditState[] = [
  {
    id: 'settings-places',
    screen: 'Settings',
    title: 'Settings: My places with two places (T36)',
    geo: 'none',
    open: placesOpen,
  },
  {
    id: 'settings-place-dialog',
    screen: 'Settings',
    title: 'Settings: a place\'s dialog ("Your place") (T36)',
    geo: 'none',
    open: async (page) => {
      await placesOpen(page);
      await page.getByRole('button', { name: 'Edit Good bin' }).click();
      await expect(page.getByTestId('place-dialog')).toBeVisible();
    },
    probe: (page) => dialogProbe(page),
  },
  {
    id: 'settings-place-deleted',
    screen: 'Settings',
    title: 'Settings: a place deleted from its dialog, from the keyboard (T36, M7)',
    geo: 'none',
    open: deletePlace,
    probe: async (page) => {
      return {
        focusAfterDelete: await focused(page),
        said: await page.getByTestId('place-live').textContent(),
      };
    },
  },
];
miscStates.find((st) => st.id === 'settings-delete-done')!.probe = async (page) => ({
  focusAfterDelete: await focused(page),
});

// The static pages (T27, B1): plain HTML, no app.
const staticStates: AuditState[] = (['landing', 'privacy', 'terms'] as const).map((name) => ({
  id: `static-${name}`,
  screen: 'Static pages',
  title: `/${name}/ (the static page, with the PropaApps mark)`,
  geo: 'none',
  open: async (page) => {
    await page.goto(`/${name}/`);
    await expect(heading1(page)).toBeVisible();
  },
}));

const STATES: AuditState[] = [
  ...introStates,
  ...goalStates,
  ...loopsStates,
  ...a1LoopsStates,
  ...sharedStates,
  ...walkingStates,
  ...binStates,
  ...summaryStates,
  ...historyStates,
  ...miscStates,
  ...placesStates,
  ...staticStates,
];

// -- the runner ----------------------------------------------------------------------------------

interface RunRecord {
  cfg: string;
  url: string;
  axe: {
    violations: {
      id: string;
      impact: string | null | undefined;
      help: string;
      tags: string[];
      nodes: { target: string; html: string; summary: string }[];
    }[];
    incomplete: { id: string; count: number; targets: string[] }[];
    passes: number;
  };
  dom: DomAudit;
  shot: string | null;
}

async function runAxe(page: Page): Promise<RunRecord['axe']> {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'])
    .analyze();
  return {
    violations: results.violations.map((v) => ({
      id: v.id,
      impact: v.impact,
      help: v.help,
      tags: v.tags.filter((t) => /^wcag\d+/.test(t) || t === 'best-practice'),
      nodes: v.nodes.slice(0, 6).map((n) => ({
        target: n.target.join(' '),
        html: n.html.slice(0, 160),
        summary: (n.failureSummary ?? '').replace(/\s+/g, ' ').slice(0, 260),
      })),
    })),
    incomplete: results.incomplete.map((v) => ({
      id: v.id,
      count: v.nodes.length,
      targets: v.nodes.slice(0, 3).map((n) => n.target.join(' ')),
    })),
    passes: results.passes.length,
  };
}

for (const state of STATES) {
  test(state.id, async ({ browser }) => {
    test.setTimeout(900_000);
    const widths: { name: 'mobile' | 'desktop'; cfgs: Cfg[] }[] = [
      { name: 'mobile', cfgs: MOBILE },
      ...(state.mobileOnly ? [] : [{ name: 'desktop' as const, cfgs: DESKTOP }]),
    ];
    const runs: RunRecord[] = [];
    const keyboards: Record<string, KeyboardAudit> = {};
    const activeAfterOpen: Record<string, string> = {};
    let aria = '';
    let probe: Record<string, unknown> | undefined;
    let openError: string | undefined;
    await mkdir(path.join(OUT, 'shots'), { recursive: true });

    for (const { name, cfgs } of widths) {
      const contextOptions: BrowserContextOptions = {
        ...(name === 'mobile' ? devices['Pixel 7'] : devices['Desktop Chrome']),
        baseURL: BASE_URL,
        viewport: name === 'mobile' ? { width: 375, height: 740 } : { width: 1280, height: 800 },
        screen: name === 'mobile' ? { width: 375, height: 740 } : { width: 1280, height: 800 },
        deviceScaleFactor: 1,
        locale: 'en-GB',
        timezoneId: 'Europe/London',
        colorScheme: 'light',
        reducedMotion: state.reducedStart ? 'reduce' : 'no-preference',
        ...(state.geo === 'none' ? {} : { geolocation: LONDON, permissions: ['geolocation'] }),
        ...(state.firstVisit ? { storageState: firstVisitRealMotion } : {}),
      };
      const context = await browser.newContext(contextOptions);
      const page = await context.newPage();
      try {
        await stubBasemap(page);
        await installLiveLog(page);
        await state.setup?.(page);
        await state.open(page);
        await settle(page, state.reducedStart);
        activeAfterOpen[name] = await page.evaluate(() => {
          const a = document.activeElement;
          return a && a !== document.body
            ? `${a.tagName.toLowerCase()} "${(a.getAttribute('aria-label') ?? a.textContent ?? '').trim().slice(0, 40)}"`
            : 'body';
        });
      } catch (error) {
        openError = `${name}: ${String(error).split('\n')[0]}`;
        await page
          .screenshot({ path: path.join(OUT, 'shots', `${state.id}__${name}-OPEN-FAILED.png`) })
          .catch(() => undefined);
        await context.close();
        continue;
      }
      for (const cfg of cfgs) {
        await applyConfig(page, cfg, state.reducedStart);
        const [axe, dom] = await Promise.all([runAxe(page), page.evaluate(auditDom)]);
        if (cfg.id === 'm-light-100') {
          // What the page exposes to assistive technology, as Playwright's ARIA snapshot.
          aria = await page
            .locator('body')
            .ariaSnapshot()
            .catch(() => '');
        }
        const shotName = `${state.id}__${cfg.id}.png`;
        await page.screenshot({ path: path.join(OUT, 'shots', shotName) }).catch(() => undefined);
        runs.push({ cfg: cfg.id, url: page.url().replace(BASE_URL, ''), axe, dom, shot: shotName });
      }
      // Keyboard last, on the 100% light pages: it leaves focus rings on screen.
      await applyConfig(page, cfgs[0]!, state.reducedStart);
      keyboards[name] = await keyboardWalk(page);
      if (name === 'mobile') {
        await applyConfig(page, MOBILE[2]!, state.reducedStart); // light, 200% text
        keyboards['mobile-200'] = await keyboardWalk(page);
      }
      await context.close();
      if (name === 'mobile' && state.probe) {
        // A fresh page: a dialog probe ends by closing the dialog.
        const fresh = await browser.newContext(contextOptions);
        const probePage = await fresh.newPage();
        try {
          await stubBasemap(probePage);
          await state.setup?.(probePage);
          await state.open(probePage);
          await settle(probePage);
          probe = await state.probe(probePage);
        } catch (error) {
          probe = { error: String(error).split('\n')[0] };
        }
        await fresh.close();
      }
    }

    await writeFile(
      path.join(OUT, `${state.id}.json`),
      JSON.stringify(
        {
          id: state.id,
          screen: state.screen,
          title: state.title,
          openError,
          activeAfterOpen,
          aria,
          probe,
          runs,
          keyboards,
        },
        null,
        1,
      ),
    );
    expect(runs.length + (openError ? 1 : 0)).toBeGreaterThan(0);
  });
}

// -- keyboard-only journeys ------------------------------------------------------------------------
//
// J1 to J3 and J4 with nothing but Tab, Shift+Tab, Enter, Space, Escape and the arrow keys. Each step
// logs how many Tab presses it took, where focus is after the screen changed, and whether the
// journey got through.

interface JourneyStep {
  step: string;
  url: string;
  tabs?: number;
  focus: string;
  note?: string;
}

const focusNow = (page: Page) =>
  page.evaluate(() => {
    const a = document.activeElement;
    if (!a || a === document.body) return 'body (nothing focused)';
    const label =
      a.getAttribute('aria-label') ??
      (a instanceof HTMLInputElement ? a.labels?.[0]?.textContent : null) ??
      a.textContent ??
      '';
    return `${a.tagName.toLowerCase()}${a.getAttribute('role') ? `[role=${a.getAttribute('role')}]` : ''} "${label.trim().replace(/\s+/g, ' ').slice(0, 40)}"`;
  });

/** Tabs forward until the focused element's description matches, up to `max` presses. */
async function tabTo(page: Page, match: RegExp, max = 30): Promise<{ ok: boolean; tabs: number }> {
  for (let i = 1; i <= max; i++) {
    await page.keyboard.press('Tab');
    if (match.test(await focusNow(page))) return { ok: true, tabs: i };
  }
  return { ok: false, tabs: max };
}

async function journeyContext(browser: Browser, name: 'mobile' | 'desktop') {
  const context = await browser.newContext({
    ...(name === 'mobile' ? devices['Pixel 7'] : devices['Desktop Chrome']),
    baseURL: BASE_URL,
    viewport: name === 'mobile' ? { width: 375, height: 740 } : { width: 1280, height: 800 },
    deviceScaleFactor: 1,
    locale: 'en-GB',
    timezoneId: 'Europe/London',
    reducedMotion: 'reduce',
    geolocation: LONDON,
    permissions: ['geolocation'],
  });
  const page = await context.newPage();
  await stubBasemap(page);
  await installFakeGeolocation(page);
  await page.clock.install({ time: T0 });
  return { context, page };
}

for (const name of ['mobile', 'desktop'] as const) {
  test(`journey-J1-J3-keyboard-${name}`, async ({ browser }) => {
    test.setTimeout(300_000);
    const { context, page } = await journeyContext(browser, name);
    const steps: JourneyStep[] = [];
    const log = async (step: string, extra: Partial<JourneyStep> = {}) => {
      await page.waitForTimeout(500);
      steps.push({
        step,
        url: page.url().replace(BASE_URL, ''),
        focus: await focusNow(page),
        ...extra,
      });
    };
    try {
      await page.goto('/?state=ready');
      await page.evaluate((fix) => window.__geo.set(fix), START_FIX);
      await log('Walk opened');
      const chip = await tabTo(page, /20 min/);
      await log('Tab to the 20 min chip', { tabs: chip.tabs, note: chip.ok ? '' : 'NOT REACHED' });
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(/\/loops$/, { timeout: 15_000 });
      await expect(page.getByTestId('loop-card').first()).toBeVisible({ timeout: 20_000 });
      await settle(page);
      await log('Loops opened after Enter on the chip');
      const start = await tabTo(page, /Start walk/);
      await log('Tab to Start walk', { tabs: start.tabs, note: start.ok ? '' : 'NOT REACHED' });
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('walking-screen')).toBeVisible({ timeout: 20_000 });
      await page.waitForTimeout(800);
      await log('Walking opened after Enter on Start walk');
      await walkAFew(page);
      const end = await tabTo(page, /End walk/);
      await log('Tab to End walk', { tabs: end.tabs, note: end.ok ? '' : 'NOT REACHED' });
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('confirm-dialog')).toBeVisible();
      await log('End-early confirm dialog opened');
      const confirm = await tabTo(page, /^button "End walk"$/, 6);
      await log('Tab to the confirm button in the dialog', {
        tabs: confirm.tabs,
        note: confirm.ok ? '' : 'NOT REACHED',
      });
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(/\/walk\/summary\//, { timeout: 15_000 });
      await page.waitForTimeout(800);
      await log('Summary opened');
      // S1: the summary's close (X), "Close", replaced "Done"; it is the first control.
      const home = await tabTo(page, /^button "Close"$/, 12);
      await log('Tab to Close', { tabs: home.tabs, note: home.ok ? '' : 'NOT REACHED' });
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(/\/$/, { timeout: 10_000 });
      await log('Back on Walk after Close');
    } catch (error) {
      await log('JOURNEY STOPPED', { note: String(error).split('\n')[0] });
    }
    await mkdir(OUT, { recursive: true });
    await writeFile(path.join(OUT, `journey-J1-J3-${name}.json`), JSON.stringify(steps, null, 1));
    await context.close();
  });

  test(`journey-J4-keyboard-${name}`, async ({ browser }) => {
    test.setTimeout(300_000);
    const { context, page } = await journeyContext(browser, name);
    const steps: JourneyStep[] = [];
    const log = async (step: string, extra: Partial<JourneyStep> = {}) => {
      await page.waitForTimeout(500);
      steps.push({
        step,
        url: page.url().replace(BASE_URL, ''),
        focus: await focusNow(page),
        ...extra,
      });
    };
    try {
      await seedDb(page, {
        walks: [walkRecent, walkYesterday, walkOlder],
        loops: [fixtureLoop],
        favourites: [favourite],
      });
      await page.goto('/');
      await log('Walk opened');
      const walks = await tabTo(page, /Walks/);
      await log('Tab to the Walks tab', { tabs: walks.tabs, note: walks.ok ? '' : 'NOT REACHED' });
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(/\/walks$/);
      await page.waitForTimeout(600);
      await log('Walks opened after Enter on the tab');
      const row = await tabTo(page, /Clapham Common|Free walk|Walk/i, 12);
      await log('Tab to the first walk or favourite', { tabs: row.tabs });
      await page.keyboard.press('Enter');
      await page.waitForTimeout(800);
      await log('Walk detail opened after Enter');
      const del = await tabTo(page, /Delete walk/, 12);
      await log('Tab to Delete walk', { tabs: del.tabs, note: del.ok ? '' : 'NOT REACHED' });
      await page.keyboard.press('Enter');
      await page.waitForTimeout(400);
      await log('Delete dialog opened');
      await page.keyboard.press('Escape');
      await page.waitForTimeout(400);
      await log('Escape closed the dialog');
      const back = await tabTo(page, /^button "Back to Walks"|Back/, 12);
      await log('Tab to Back', { tabs: back.tabs });
      await page.goto('/');
      const gear = await tabTo(page, /Settings/, 6);
      await log('Tab to the Settings gear', { tabs: gear.tabs });
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(/\/settings$/);
      await page.waitForTimeout(500);
      await log('Settings opened after Enter on the gear');
      const dark = await tabTo(page, /System|Light|Dark|Auto/, 6);
      await log('Tab to the theme control', {
        tabs: dark.tabs,
        note: dark.ok ? '' : 'NOT REACHED (radio group: one stop)',
      });
      await page.keyboard.press('ArrowRight');
      await log('Arrow key inside the theme group');
      const del2 = await tabTo(page, /Delete all data/, 20);
      await log('Tab to Delete all data', { tabs: del2.tabs, note: del2.ok ? '' : 'NOT REACHED' });
      await page.keyboard.press('Enter');
      await page.waitForTimeout(400);
      await log('Delete-all dialog opened');
      await page.keyboard.press('Escape');
      await page.waitForTimeout(400);
      await log('Escape closed the dialog');
    } catch (error) {
      await log('JOURNEY STOPPED', { note: String(error).split('\n')[0] });
    }
    await mkdir(OUT, { recursive: true });
    await writeFile(path.join(OUT, `journey-J4-${name}.json`), JSON.stringify(steps, null, 1));
    await context.close();
  });
}

// -- focus evidence ---------------------------------------------------------------------------------
//
// Keyboard focus on a few controls, as close-up screenshots: the ones the Tab walk reports with no ring
// (plain <button>/<a> that use the react-aria-only `focusRing` classes) next to one that has it.

async function shotFocus(page: Page, name: string) {
  const rect = await page.evaluate(() => {
    const a = document.activeElement;
    if (!a) return null;
    const r = a.getBoundingClientRect();
    return {
      x: r.x,
      y: r.y,
      w: r.width,
      h: r.height,
      vw: window.innerWidth,
      vh: window.innerHeight,
    };
  });
  if (!rect) return;
  const pad = 24;
  const x = Math.max(0, Math.floor(rect.x - pad));
  const y = Math.max(0, Math.floor(rect.y - pad));
  await page.screenshot({
    path: path.join(OUT, 'shots', `focus-${name}.png`),
    clip: {
      x,
      y,
      width: Math.min(rect.vw - x, Math.ceil(rect.w + pad * 2)),
      height: Math.min(rect.vh - y, Math.ceil(rect.h + pad * 2)),
    },
  });
}

test('focus-evidence', async ({ browser }) => {
  test.setTimeout(300_000);
  await mkdir(path.join(OUT, 'shots'), { recursive: true });
  const { context, page } = await journeyContext(browser, 'mobile');
  await page.evaluate(() => undefined);
  await page.goto('/?state=ready');
  await page.evaluate((fix) => window.__geo.set(fix), START_FIX);
  await goalChip(page, '40 min').click();
  await expect(page.getByTestId('loop-card').first()).toBeVisible({ timeout: 20_000 });
  await settle(page);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  for (const [match, name] of [
    [/Back/, 'loops-back'],
    [/Map credits/, 'loops-credits'],
    [/Resize loop options/, 'loops-sheet-handle'],
    [/Show loop 1 of 3/, 'loops-dot'],
    [/Shuffle/, 'loops-shuffle-has-ring'],
  ] as const) {
    const found = await tabTo(page, match, 20);
    if (found.ok) await shotFocus(page, name);
  }
  await page.evaluate(() => {
    const carousel = document.querySelector<HTMLElement>('[data-testid=loop-carousel]');
    carousel?.focus();
  });
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await shotFocus(page, 'loops-carousel');

  await seedDb(page, { walks: [walkRecent, walkOlder], loops: [fixtureLoop] });
  await page.goto('/walks');
  await expect(page.getByTestId('walk-row').first()).toBeVisible();
  await tabTo(page, /Clapham Common loop/, 4);
  await shotFocus(page, 'walks-row');

  await openWalking(page);
  await walkAFew(page, 3);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  for (const [match, name] of [
    [/Dismiss/, 'walking-dismiss'],
    [/Map credits/, 'walking-credits'],
    [/Pause/, 'walking-pause-has-ring'],
  ] as const) {
    const found = await tabTo(page, match, 10);
    if (found.ok) await shotFocus(page, name);
  }
  await context.close();
});

// -- mid-animation (A1) ---------------------------------------------------------------------------
//
// The motion pass (M0 to M9, S1) made screens, dialogs, panels, notices and lists move. Each moment
// below is frozen part-way (`holdFrames`: the page pauses each animation that starts inside the
// selector, `ms` into it) right after a keyboard press, and then measured: axe's colour contrast
// on what is on screen in that frame, where focus is (it must be on the new thing, never in a
// leaving copy), and which properties are moving. Run with motion on (light, dark, 100% and 200%
// text) and with reduced motion, where only opacity may change (DESIGN.md §5). Screen
// transitions are View Transitions: their frames are pictures of the two screens, which axe
// cannot read, so for those the focus and the moving properties are what is recorded.

interface Moment {
  id: string;
  title: string;
  firstVisit?: boolean;
  /** Opens the screen the moment starts from (on a page that has nothing held yet). */
  prepare: (page: Page) => Promise<void>;
  /** Where the animations to freeze start. */
  hold: string;
  ms: number;
  /** The key press that starts the motion. */
  trigger: (page: Page) => Promise<void>;
}

const moments: Moment[] = [
  {
    id: 'tab-switch',
    title: 'Walk to Walks with the keyboard: the screens crossfade (View Transition)',
    prepare: async (page) => {
      await seedDb(page, { walks: [walkRecent, walkOlder], loops: [fixtureLoop] });
      await page.goto('/');
      await expect(heading1(page)).toBeVisible();
      await page.getByRole('link', { name: 'Walks' }).focus();
    },
    hold: 'html',
    ms: 120,
    trigger: (page) => page.keyboard.press('Enter'),
  },
  {
    id: 'screen-forward',
    title: 'Walk to Settings (the gear): the new screen slides in (View Transition)',
    prepare: async (page) => {
      await page.goto('/');
      await expect(heading1(page)).toBeVisible();
      await page.getByRole('link', { name: 'Settings' }).focus();
    },
    hold: 'html',
    ms: 150,
    trigger: (page) => page.keyboard.press('Enter'),
  },
  {
    id: 'intro-step',
    title: 'Intro, Next: the step slides in and fades',
    firstVisit: true,
    prepare: async (page) => {
      await page.goto('/');
      await introNext(page).focus();
    },
    hold: '[data-testid=intro-body]',
    ms: 120,
    trigger: (page) => page.keyboard.press('Enter'),
  },
  {
    id: 'dialog-open',
    title: 'Settings, Delete all data: the scrim and the dialog fade and rise in',
    prepare: async (page) => {
      await seedDb(page, {});
      await page.goto('/settings');
      await page.getByRole('button', { name: 'Delete all data' }).focus();
    },
    hold: '.ol-scrim',
    ms: 90,
    trigger: (page) => page.keyboard.press('Enter'),
  },
  {
    id: 'options-panel',
    title: 'Loops, the options button: the panel grows from it',
    prepare: async (page) => {
      await loopsReady(page);
      await page.getByTestId('loop-modes-toggle').focus();
    },
    hold: '[data-testid=loop-modes]',
    ms: 90,
    trigger: (page) => page.keyboard.press('Enter'),
  },
  {
    id: 'shuffle-swap',
    title: 'Loops, Shuffle: the old cards blur out as the new ones come in',
    prepare: async (page) => {
      await loopsReady(page);
      await page.getByRole('button', { name: 'Shuffle' }).focus();
    },
    hold: '[data-testid=loop-swap]',
    ms: 120,
    trigger: (page) => page.keyboard.press('Enter'),
  },
  {
    id: 'credits-panel',
    title: 'Loops, the map credits: the panel grows from the "i"',
    prepare: async (page) => {
      await loopsReady(page);
      await page.getByTestId('credits-button').first().focus();
    },
    hold: '[data-testid=credits-panel]',
    ms: 90,
    trigger: (page) => page.keyboard.press('Enter'),
  },
  {
    id: 'places-row-leaves',
    title: 'Settings, a place deleted: its row fades while its space closes',
    prepare: async (page) => {
      await placesOpen(page);
      await page.getByRole('button', { name: 'Edit Good bin' }).focus();
      await page.keyboard.press('Enter');
      await page.getByRole('button', { name: 'Delete place' }).click();
      await page.getByRole('button', { name: 'Delete place' }).focus();
    },
    hold: '[data-testid=places-list]',
    ms: 100,
    trigger: (page) => page.keyboard.press('Enter'),
  },
];

async function momentRun(browser: Browser, moment: Moment, cfg: Cfg) {
  const context = await browser.newContext({
    ...devices['Pixel 7'],
    baseURL: BASE_URL,
    viewport: { width: cfg.width, height: cfg.height },
    deviceScaleFactor: 1,
    locale: 'en-GB',
    timezoneId: 'Europe/London',
    colorScheme: cfg.scheme,
    reducedMotion: cfg.reduced ? 'reduce' : 'no-preference',
    geolocation: LONDON,
    permissions: ['geolocation'],
    ...(moment.firstVisit ? { storageState: firstVisitRealMotion } : {}),
  });
  const page = await context.newPage();
  try {
    await stubBasemap(page);
    await moment.prepare(page);
    await page.addStyleTag({ content: `html { font-size: ${cfg.scale}% !important; }` });
    await settle(page);
    await holdFrames(page, moment.hold, moment.ms);
    await moment.trigger(page);
    const caught = await held(page)
      .then(() => true)
      .catch(() => false);
    const moving = await page.evaluate(() =>
      document
        .getAnimations()
        .filter((a) => a.playState === 'paused')
        .flatMap((a) => {
          const effect = a.effect as KeyframeEffect | null;
          const props = new Set<string>();
          for (const frame of effect?.getKeyframes() ?? [])
            for (const key of Object.keys(frame))
              if (!['offset', 'computedOffset', 'easing', 'composite'].includes(key))
                props.add(key);
          return [...props].map((p) => `${effect?.pseudoElement ?? 'el'}:${p}`);
        }),
    );
    const focus = await focused(page);
    let contrast: { target: string; summary: string }[] = [];
    if (caught && moment.hold !== 'html') {
      const results = await new AxeBuilder({ page }).withRules(['color-contrast']).analyze();
      contrast = results.violations.flatMap((v) =>
        v.nodes.slice(0, 6).map((n) => ({
          target: n.target.join(' '),
          summary: (n.failureSummary ?? '').replace(/\s+/g, ' ').slice(0, 200),
        })),
      );
    }
    const shot = `moment-${moment.id}__${cfg.id}.png`;
    await page.screenshot({ path: path.join(OUT, 'shots', shot) }).catch(() => undefined);
    await page.keyboard.press('Tab');
    const focusAfterTab = await focused(page);
    await releaseFrames(page);
    return {
      cfg: cfg.id,
      caught,
      moving: [...new Set(moving)],
      focus,
      focusAfterTab,
      contrast,
      shot,
    };
  } catch (error) {
    return { cfg: cfg.id, error: String(error).split('\n')[0] };
  } finally {
    await context.close();
  }
}

const MOMENT_CFGS: Cfg[] = [MOBILE[0]!, MOBILE[1]!, MOBILE[2]!, MOBILE[4]!];

for (const moment of moments) {
  test(`moment-${moment.id}`, async ({ browser }) => {
    test.setTimeout(300_000);
    await mkdir(path.join(OUT, 'shots'), { recursive: true });
    const runs = [];
    for (const cfg of MOMENT_CFGS) runs.push(await momentRun(browser, moment, cfg));
    await writeFile(
      path.join(OUT, `moment-${moment.id}.json`),
      JSON.stringify({ id: moment.id, title: moment.title, runs }, null, 1),
    );
  });
}
