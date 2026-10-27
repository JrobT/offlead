#!/usr/bin/env node
// Forks OpenFreeMap's "Positron" style into Offlead's light and dark map styles.
//
//   node scripts/map-styles/fork-style.mjs           # rebuild from the committed snapshot
//   node scripts/map-styles/fork-style.mjs --fetch    # re-download Positron first
//
// The base is the committed snapshot positron.json (so the build is repeatable and
// style.test.ts can check that the style files equal this script's output). `--fetch`
// refreshes the snapshot from https://tiles.openfreemap.org/styles/positron.
// Output: src/lib/map/style-light.json and src/lib/map/style-dark.json.
//
// What changes (see docs/evidence/T08/README.md):
//   - every colour comes from the DESIGN.md "Map style" tokens (land, park, wood,
//     water, road, road-casing, label); nothing else is left;
//   - green is painted by the same allowlist the loop scorer uses
//     (GREEN_ALLOWLIST in packages/core/src/tiles.ts), so what looks green is
//     what scores as green; protected-area and heritage polygons stay land;
//   - labels are quiet: one regular weight, `map-label`, a `map-land` halo,
//     no upper-casing, and no icons at all (so no sprite either);
//   - boundaries are dropped; the tile source stays OpenFreeMap.
//
// The token values below are checked against DESIGN.md and tokens.css by
// src/lib/map/style.test.ts, so they can't drift.

import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PALETTES = {
  light: {
    land: '#F1F3EE',
    park: '#C9E4CF',
    wood: '#B3D5BC',
    water: '#CDE2F0',
    road: '#FFFFFF',
    roadCasing: '#E2E6E0',
    label: '#4D5C52',
  },
  dark: {
    land: '#121916',
    park: '#1A2C25',
    wood: '#21362B',
    water: '#1C2B35',
    road: '#2A342E',
    roadCasing: '#1E2722',
    label: '#A2B3A8',
  },
};

// Mirrors GREEN_ALLOWLIST in packages/core/src/tiles.ts (a test keeps them equal).
const GREEN_PARK_CLASSES = ['nature_reserve'];
const GREEN_LANDCOVER_WOOD = ['wood', 'forest'];
const GREEN_LANDCOVER_OPEN = [
  'park',
  'grass',
  'grassland',
  'meadow',
  'recreation_ground',
  'village_green',
  'scrub',
  'heath',
];

const ATTRIBUTION = '© OpenStreetMap contributors · OpenFreeMap · OpenMapTiles';
const SOURCE_URL = 'https://tiles.openfreemap.org/planet';
const POLYGON = ['match', ['geometry-type'], ['MultiPolygon', 'Polygon'], true, false];
const SUBCLASS_IN = (values) => ['match', ['get', 'subclass'], values, true, false];

const here = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(here, '../../src/lib/map');
export const snapshotFile = path.join(here, 'positron.json');

async function fetchBase() {
  const res = await fetch('https://tiles.openfreemap.org/styles/positron');
  if (!res.ok) throw new Error(`Could not fetch Positron: ${res.status}`);
  return res.json();
}

/** Zoom-faded fill used for landcover so low zooms stay calm. */
const FADE_IN = ['interpolate', ['linear'], ['zoom'], 8, 0, 12, 1];

export function build(base, theme) {
  const c = PALETTES[theme];
  const byId = new Map(base.layers.map((l) => [l.id, l]));
  const get = (id) => {
    const layer = byId.get(id);
    if (!layer) throw new Error(`Positron no longer has layer "${id}"; review the fork.`);
    return structuredClone(layer);
  };
  /** Clones a Positron layer and replaces its paint. */
  const recolour = (id, paint, extra = {}) => {
    const layer = get(id);
    layer.paint = paint;
    Object.assign(layer, extra);
    return layer;
  };

  const layers = [];
  layers.push({ id: 'background', type: 'background', paint: { 'background-color': c.land } });

  // Green space, from the scorer's allowlist.
  layers.push({
    id: 'park',
    type: 'fill',
    source: 'openmaptiles',
    'source-layer': 'park',
    filter: ['all', POLYGON, ['match', ['get', 'class'], GREEN_PARK_CLASSES, true, false]],
    paint: { 'fill-color': c.park },
  });
  layers.push({
    id: 'landcover_open_green',
    type: 'fill',
    source: 'openmaptiles',
    'source-layer': 'landcover',
    filter: ['all', POLYGON, SUBCLASS_IN(GREEN_LANDCOVER_OPEN)],
    paint: { 'fill-color': c.park, 'fill-opacity': FADE_IN },
  });
  layers.push({
    id: 'landcover_wood',
    type: 'fill',
    source: 'openmaptiles',
    'source-layer': 'landcover',
    minzoom: 8,
    filter: ['all', POLYGON, SUBCLASS_IN(GREEN_LANDCOVER_WOOD)],
    paint: { 'fill-color': c.wood, 'fill-opacity': FADE_IN },
  });

  layers.push(recolour('water', { 'fill-antialias': true, 'fill-color': c.water }));
  layers.push(recolour('waterway', { 'line-color': c.water }));
  layers.push(
    recolour('building', {
      'fill-antialias': true,
      'fill-color': c.roadCasing,
      'fill-opacity': 0.7,
    }),
  );

  // Roads. Casings first, then fills, in Positron's order. Paths get a quiet
  // road-coloured line: they are what a dog walk is made of.
  layers.push(
    recolour('tunnel_motorway_casing', {
      ...get('tunnel_motorway_casing').paint,
      'line-color': c.roadCasing,
    }),
  );
  layers.push(
    recolour('tunnel_motorway_inner', {
      ...get('tunnel_motorway_inner').paint,
      'line-color': c.road,
      'line-opacity': 0.6,
    }),
  );
  for (const id of ['aeroway-taxiway', 'aeroway-runway-casing']) {
    layers.push(recolour(id, { ...get(id).paint, 'line-color': c.roadCasing }));
  }
  layers.push(
    recolour('aeroway-area', {
      'fill-color': c.road,
      'fill-opacity': get('aeroway-area').paint['fill-opacity'],
    }),
  );
  layers.push(recolour('aeroway-runway', { ...get('aeroway-runway').paint, 'line-color': c.road }));
  layers.push(recolour('road_area_pier', { 'fill-antialias': true, 'fill-color': c.road }));
  layers.push(recolour('road_pier', { ...get('road_pier').paint, 'line-color': c.road }));

  const minor = get('highway_minor');
  const casingWidth = ['interpolate', ['exponential', 1.55], ['zoom'], 13, 3, 20, 24];
  layers.push({
    ...structuredClone(minor),
    id: 'highway_minor_casing',
    paint: { 'line-color': c.roadCasing, 'line-width': casingWidth },
  });
  layers.push(
    recolour('highway_minor', { 'line-color': c.road, 'line-width': minor.paint['line-width'] }),
  );
  layers.push(
    recolour('highway_path', {
      'line-color': c.road,
      'line-opacity': 1,
      'line-width': ['interpolate', ['exponential', 1.2], ['zoom'], 13, 1.2, 20, 11],
    }),
  );
  layers.push(
    recolour('highway_major_casing', {
      ...get('highway_major_casing').paint,
      'line-color': c.roadCasing,
    }),
  );
  layers.push(
    recolour('highway_major_inner', { ...get('highway_major_inner').paint, 'line-color': c.road }),
  );
  layers.push(
    recolour('highway_major_subtle', {
      ...get('highway_major_subtle').paint,
      'line-color': c.roadCasing,
    }),
  );
  layers.push(
    recolour('highway_motorway_casing', {
      ...get('highway_motorway_casing').paint,
      'line-color': c.roadCasing,
    }),
  );
  layers.push(
    recolour('highway_motorway_inner', {
      ...get('highway_motorway_inner').paint,
      'line-color': c.road,
    }),
  );
  layers.push(
    recolour('highway_motorway_subtle', {
      ...get('highway_motorway_subtle').paint,
      'line-color': c.roadCasing,
    }),
  );
  for (const id of ['railway_transit', 'railway_service', 'railway']) {
    layers.push(recolour(id, { ...get(id).paint, 'line-color': c.roadCasing }));
  }
  for (const id of ['railway_transit_dashline', 'railway_service_dashline', 'railway_dashline']) {
    layers.push(recolour(id, { ...get(id).paint, 'line-color': c.road }));
  }
  layers.push(
    recolour('highway_motorway_bridge_casing', {
      ...get('highway_motorway_bridge_casing').paint,
      'line-color': c.roadCasing,
    }),
  );
  layers.push(
    recolour('highway_motorway_bridge_inner', {
      ...get('highway_motorway_bridge_inner').paint,
      'line-color': c.road,
    }),
  );

  // Labels: quiet. One regular weight (water stays italic), `label` colour,
  // a land-coloured halo, sentence case, no icons.
  const halo = {
    'text-color': c.label,
    'text-halo-color': c.land,
    'text-halo-width': 1.4,
    'text-halo-blur': 0.5,
  };
  const quietLabel = (id, { italic = false } = {}) => {
    const layer = get(id);
    layer.paint = { ...halo };
    delete layer.layout['text-transform'];
    delete layer.layout['icon-image'];
    delete layer.layout['icon-size'];
    delete layer.layout['icon-allow-overlap'];
    delete layer.layout['icon-optional'];
    layer.layout['text-font'] = [italic ? 'Noto Sans Italic' : 'Noto Sans Regular'];
    return layer;
  };
  for (const id of ['waterway_line_label', 'water_name_point_label', 'water_name_line_label']) {
    layers.push(quietLabel(id, { italic: true }));
  }
  for (const id of ['highway-name-path', 'highway-name-minor', 'highway-name-major']) {
    layers.push(quietLabel(id));
  }
  for (const id of [
    'label_other',
    'label_village',
    'label_town',
    'label_state',
    'label_city',
    'label_city_capital',
    'label_country_3',
    'label_country_2',
    'label_country_1',
  ]) {
    layers.push(quietLabel(id));
  }

  return {
    version: 8,
    name: `Offlead ${theme}`,
    metadata: {
      'offlead:theme': theme,
      'offlead:attribution': ATTRIBUTION,
      'offlead:forked-from': 'OpenFreeMap Positron (https://tiles.openfreemap.org/styles/positron)',
      'offlead:generator': 'apps/web/scripts/map-styles/fork-style.mjs',
    },
    center: [-0.15, 51.5],
    zoom: 12,
    sources: {
      openmaptiles: { type: 'vector', url: SOURCE_URL, attribution: ATTRIBUTION },
    },
    glyphs: base.glyphs,
    layers: layers.map((layer) => ({
      ...layer,
      source: layer.type === 'background' ? undefined : 'openmaptiles',
    })),
  };
}

/** Both styles, as the JSON the files hold (what `JSON.stringify` keeps). */
export function buildStyles(base) {
  return {
    light: JSON.parse(JSON.stringify(build(base, 'light'))),
    dark: JSON.parse(JSON.stringify(build(base, 'dark'))),
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  if (process.argv.includes('--fetch')) {
    await writeFile(snapshotFile, `${JSON.stringify(await fetchBase(), null, 2)}\n`);
    console.log(`${snapshotFile}: refreshed`);
  }
  const base = JSON.parse(await readFile(snapshotFile, 'utf8'));
  for (const [theme, style] of Object.entries(buildStyles(base))) {
    const file = path.join(outDir, `style-${theme}.json`);
    await writeFile(file, `${JSON.stringify(style, null, 2)}\n`);
    console.log(`${file}: ${style.layers.length} layers`);
  }
}
