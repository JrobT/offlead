import { distanceMeters, type LoadedTile } from '@offlead/core';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { buildWalkGraph, syntheticCandidates } from './synthetic-loops';

const fixture = new URL('../../packages/core/test-fixtures/14-8185-5451.pbf.gz', import.meta.url);
const tiles: LoadedTile[] = [
  { tile: { z: 14, x: 8185, y: 5451 }, data: gunzipSync(readFileSync(fixture)) },
];
// The middle of the Clapham tile, so 20-minute loops stay on it.
const start = { lat: 51.4605, lng: -0.1428 };

describe('synthetic loops from a real tile', () => {
  const graph = buildWalkGraph(tiles);

  it('builds a mostly connected walking graph (T-junctions repaired)', () => {
    let main = 0;
    for (let i = 0; i < graph.nodeCount; i++) main += graph.mainComponent[i]!;
    expect(graph.nodeCount).toBeGreaterThan(1000);
    expect(main / graph.nodeCount).toBeGreaterThan(0.85);
  });

  it('makes closed loops near the target, deterministically', () => {
    const loops = syntheticCandidates(graph, start, 1440, 6);
    expect(loops.length).toBeGreaterThanOrEqual(5);
    for (const loop of loops) {
      const first = loop.coordinates[0]!;
      const last = loop.coordinates[loop.coordinates.length - 1]!;
      expect(distanceMeters(first, last)).toBeLessThan(1);
      expect(loop.distanceMeters / 1440).toBeGreaterThan(0.75);
      expect(loop.distanceMeters / 1440).toBeLessThan(1.3);
    }
    expect(syntheticCandidates(graph, start, 1440, 6)).toEqual(loops);
    expect(new Set(loops.map((l) => l.seed)).size).toBe(loops.length);
  });
});
