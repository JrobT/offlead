import { GREEN_ALLOWLIST } from '@offlead/core';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  attributionOf,
  fallbackStyle,
  PRIMARY_ATTRIBUTION,
  PRIMARY_SOURCE_ID,
  primaryStyle,
} from './basemap';
import { buildStyles } from '../../../scripts/map-styles/fork-style.mjs';
import styleDark from './style-dark.json';
import styleLight from './style-light.json';

const repoRoot = path.resolve(import.meta.dirname, '../../../../..');
const designMd = readFileSync(path.join(repoRoot, 'DESIGN.md'), 'utf8');
const tokensCss = readFileSync(path.join(repoRoot, 'apps/web/src/styles/tokens.css'), 'utf8');

/** The "Map style" table in DESIGN.md §1: token → { light, dark } hex. */
function designMapTokens(): Record<string, { light: string; dark: string }> {
  const section = designMd.split('### Map style')[1]?.split('\n### ')[0] ?? '';
  const rows = [
    ...section.matchAll(
      /^\|\s*`(map-[a-z-]+)`\s*\|\s*`(#[0-9A-Fa-f]{6})`\s*\|\s*`(#[0-9A-Fa-f]{6})`\s*\|/gm,
    ),
  ];
  return Object.fromEntries(
    rows.map((m) => [m[1]!, { light: m[2]!.toUpperCase(), dark: m[3]!.toUpperCase() }]),
  );
}

const tokens = designMapTokens();
const styles = { light: styleLight, dark: styleDark } as const;

const CSS_COLOUR_NAMES = new Set(
  (
    'aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown ' +
    'burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan ' +
    'darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid ' +
    'darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet ' +
    'deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ' +
    'ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki ' +
    'lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow ' +
    'lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray ' +
    'lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine ' +
    'mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise ' +
    'mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab ' +
    'orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru ' +
    'pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown ' +
    'seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan ' +
    'teal thistle tomato transparent turquoise violet wheat white whitesmoke yellow yellowgreen'
  ).split(' '),
);
const COLOUR_FUNCTION = /^(#|rgb|hsl|hwb|lab|lch|oklab|oklch|color\()/i;

/** Whether a string in a style is a colour: hex, a colour function, or a CSS colour name. */
export function looksLikeColour(value: string): boolean {
  return COLOUR_FUNCTION.test(value) || CSS_COLOUR_NAMES.has(value.toLowerCase());
}

/**
 * Every colour used by paint properties, anywhere in a style: values of `*-color`
 * keys, and strings inside expressions that are colours (hex, functions, or names
 * such as "red" or "transparent").
 */
export function paintColours(style: unknown): string[] {
  const found: string[] = [];
  const walk = (value: unknown, key = '', inExpression = false): void => {
    // A plain `*-color` value is a colour whatever it says; in an expression only colour-like strings are.
    if (typeof value === 'string' && /color$/.test(key) && !inExpression) found.push(value);
    else if (Array.isArray(value)) {
      value.forEach((v) =>
        typeof v === 'string' && looksLikeColour(v) ? found.push(v) : walk(v, key, true),
      );
    } else if (value && typeof value === 'object') {
      Object.entries(value).forEach(([k, v]) => walk(v, k));
    }
  };
  walk(style);
  return found;
}

describe('paintColours (the checker itself)', () => {
  it('finds hex, functions and colour names, in values and in expressions', () => {
    const style = {
      layers: [
        { paint: { 'line-color': 'red' } },
        { paint: { 'fill-color': ['interpolate', ['linear'], ['zoom'], 5, 'tomato', 9, '#fff'] } },
        { paint: { 'line-color': ['step', ['zoom'], 'hsl(0, 0%, 50%)', 8, 'rebeccapurple'] } },
        { paint: { 'circle-color': ['match', ['get', 'class'], 'park', 'Green', 'transparent'] } },
      ],
    };
    expect(paintColours(style)).toEqual([
      'red',
      'tomato',
      '#fff',
      'hsl(0, 0%, 50%)',
      'rebeccapurple',
      'Green',
      'transparent',
    ]);
  });

  it('does not mistake expression words for colours', () => {
    const style = {
      layers: [
        { paint: { 'line-width': ['interpolate', ['exponential', 1.4], ['zoom'], 4, 2, 6, 1.3] } },
        { filter: ['match', ['get', 'class'], ['park', 'wood'], true, false] },
      ],
    };
    expect(paintColours(style)).toEqual([]);
  });
});

describe('DESIGN.md map tokens', () => {
  it('map labels are 4.5:1 on every ground they sit on, light and dark (M10, WCAG 1.4.3)', () => {
    const lum = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
      const lin = (v: number) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
      return 0.2126 * lin(r!) + 0.7152 * lin(g!) + 0.0722 * lin(b!);
    };
    const ratio = (a: string, b: string) => {
      const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
      return (hi! + 0.05) / (lo! + 0.05);
    };
    for (const theme of ['light', 'dark'] as const) {
      for (const ground of ['map-land', 'map-park', 'map-wood', 'map-water', 'map-road']) {
        expect(
          ratio(tokens['map-label']![theme], tokens[ground]![theme]),
          `${theme} label on ${ground}`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('are all found in DESIGN.md (the parser works)', () => {
    expect(Object.keys(tokens).sort()).toEqual(
      [
        'map-land',
        'map-label',
        'map-park',
        'map-road',
        'map-road-casing',
        'map-water',
        'map-wood',
      ].sort(),
    );
  });

  it('match tokens.css, light and dark', () => {
    for (const [name, value] of Object.entries(tokens)) {
      const decls = [
        ...tokensCss.matchAll(new RegExp(`--ol-${name}:\\s*(#[0-9a-fA-F]{6});`, 'g')),
      ].map((m) => m[1]!.toUpperCase());
      // :root (light), the prefers-color-scheme block and :root[data-theme='dark'].
      expect(decls, name).toEqual([value.light, value.dark, value.dark]);
    }
  });

  for (const theme of ['light', 'dark'] as const) {
    it(`every token appears in the ${theme} style`, () => {
      const used = new Set(paintColours(styles[theme]).map((c) => c.toUpperCase()));
      for (const [name, value] of Object.entries(tokens)) {
        expect(used.has(value[theme]), `${name} ${value[theme]} in ${theme}`).toBe(true);
      }
    });

    it(`the ${theme} style uses no colour outside the tokens`, () => {
      const allowed = new Set(Object.values(tokens).map((v) => v[theme]));
      const stray = paintColours(styles[theme]).filter((c) => !allowed.has(c.toUpperCase()));
      expect(stray).toEqual([]);
    });
  }
});

describe('the forked styles', () => {
  for (const theme of ['light', 'dark'] as const) {
    const style = styles[theme];

    it(`${theme}: keeps the OpenFreeMap tile source`, () => {
      const source = style.sources[PRIMARY_SOURCE_ID];
      expect(source.type).toBe('vector');
      expect(source.url).toBe('https://tiles.openfreemap.org/planet');
      expect(style.glyphs).toContain('tiles.openfreemap.org');
    });

    it(`${theme}: carries the credit line`, () => {
      expect(attributionOf(style as never)).toBe(
        '© OpenStreetMap contributors · OpenFreeMap · OpenMapTiles',
      );
      expect(PRIMARY_ATTRIBUTION).toBe(attributionOf(style as never));
    });

    it(`${theme}: has no icons, sprite or upper-casing (quiet labels)`, () => {
      expect('sprite' in style).toBe(false);
      for (const layer of style.layers) {
        const layout = ((layer as { layout?: Record<string, unknown> }).layout ?? {}) as Record<
          string,
          unknown
        >;
        expect(
          Object.keys(layout).filter((k) => k.startsWith('icon-')),
          layer.id,
        ).toEqual([]);
        expect(layout['text-transform'], layer.id).toBeUndefined();
      }
    });

    it(`${theme}: every label is map-label on a map-land halo`, () => {
      const labels = style.layers.filter((l) => l.type === 'symbol');
      expect(labels.length).toBeGreaterThan(10);
      for (const layer of labels) {
        const paint = (layer as unknown as { paint: Record<string, string> }).paint;
        expect(paint['text-color'], layer.id).toBe(tokens['map-label']![theme]);
        expect(paint['text-halo-color'], layer.id).toBe(tokens['map-land']![theme]);
      }
    });

    it(`${theme}: no layer reads a source the style doesn't have`, () => {
      for (const layer of style.layers) {
        const source = (layer as { source?: string }).source;
        if (layer.type !== 'background')
          expect(Object.keys(style.sources), layer.id).toContain(source);
      }
    });

    it(`${theme}: layer ids are unique and don't collide with the route layers`, () => {
      const ids = style.layers.map((l) => l.id);
      expect(new Set(ids).size).toBe(ids.length);
      expect(ids.filter((id) => id.startsWith('offlead-'))).toEqual([]);
    });
  }

  it('paints green with the same allowlist the loop scorer uses', () => {
    const byId = (id: string) =>
      styleLight.layers.find((l) => l.id === id) as unknown as { filter: unknown[] };
    const matchValues = (filter: unknown[]): string[] => {
      const found: string[] = [];
      const walk = (v: unknown) => {
        if (Array.isArray(v)) {
          if (v[0] === 'match' && Array.isArray(v[2]) && v[2].every((x) => typeof x === 'string')) {
            found.push(...(v[2] as string[]));
          }
          v.forEach(walk);
        }
      };
      walk(filter);
      return found;
    };
    const park = matchValues(byId('park').filter).filter(
      (v) => v !== 'MultiPolygon' && v !== 'Polygon',
    );
    expect(park.sort()).toEqual([...GREEN_ALLOWLIST.park].sort());

    const open = matchValues(byId('landcover_open_green').filter).filter(
      (v) => v !== 'MultiPolygon' && v !== 'Polygon',
    );
    const wood = matchValues(byId('landcover_wood').filter).filter(
      (v) => v !== 'MultiPolygon' && v !== 'Polygon',
    );
    expect([...open, ...wood].sort()).toEqual([...GREEN_ALLOWLIST.landcover].sort());
    // Woods get their own (slightly deeper) token.
    expect(wood.sort()).toEqual(['forest', 'wood']);
  });
});

describe('primaryStyle and fallbackStyle', () => {
  it('pick the style for the theme', () => {
    expect(primaryStyle('light').style).toBe(styleLight);
    expect(primaryStyle('dark').style).toBe(styleDark);
  });

  it('have no fallback unless one is configured', () => {
    expect(fallbackStyle('light', null)).toBeNull();
    expect(fallbackStyle('light', undefined)).toBeNull();
    expect(fallbackStyle('light', {})).toBeNull();
  });

  it('point our style at a PMTiles archive, with its own credit', () => {
    const fb = fallbackStyle('dark', { pmtilesUrl: 'https://maps.example/london.pmtiles' });
    const style = fb?.style as { sources: Record<string, { url: string }>; layers: unknown[] };
    expect(style.sources[PRIMARY_SOURCE_ID]?.url).toBe(
      'pmtiles://https://maps.example/london.pmtiles',
    );
    expect(style.layers).toHaveLength(styleDark.layers.length);
    expect(fb?.attribution).toBe('© OpenStreetMap contributors · Protomaps');
    // The primary style is left alone.
    expect(styleDark.sources[PRIMARY_SOURCE_ID].url).toBe('https://tiles.openfreemap.org/planet');
  });

  it('use a style URL as is, with {theme} filled in', () => {
    expect(fallbackStyle('dark', { styleUrl: 'https://maps.example/{theme}.json' })?.style).toBe(
      'https://maps.example/dark.json',
    );
  });
});

describe('the style files come from the fork script', () => {
  it('equal fork-style.mjs run on the committed Positron snapshot', () => {
    const base = JSON.parse(
      readFileSync(path.join(repoRoot, 'apps/web/scripts/map-styles/positron.json'), 'utf8'),
    );
    const built = buildStyles(base);
    // If this fails: node scripts/map-styles/fork-style.mjs && pnpm exec prettier --write src/lib/map
    expect(built.light).toEqual(styleLight);
    expect(built.dark).toEqual(styleDark);
  });
});
