import { readFileSync } from 'node:fs';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { PMTiles, type RangeResponse, type Source } from 'pmtiles';
import { describe, expect, it } from 'vitest';
import { buildPmtiles } from './pmtiles-fixture';

const fixtures = path.resolve(import.meta.dirname, '../../../../../packages/core/test-fixtures');
const tile = (name: string) => new Uint8Array(readFileSync(path.join(fixtures, name)));

/** Serves an in-memory archive the way an HTTP range request would. */
class MemorySource implements Source {
  constructor(private readonly bytes: Uint8Array) {}
  getKey() {
    return 'memory';
  }
  async getBytes(offset: number, length: number): Promise<RangeResponse> {
    const slice = this.bytes.slice(offset, offset + length);
    return {
      data: slice.buffer.slice(
        slice.byteOffset,
        slice.byteOffset + slice.byteLength,
      ) as ArrayBuffer,
    };
  }
}

describe('buildPmtiles', () => {
  const archive = buildPmtiles([
    { z: 14, x: 8185, y: 5451, data: tile('14-8185-5451.pbf.gz') },
    { z: 14, x: 8184, y: 5443, data: tile('14-8184-5443.pbf.gz') },
    { z: 14, x: 8191, y: 5450, data: tile('14-8191-5450.pbf.gz') },
  ]);
  const reader = new PMTiles(new MemorySource(archive));

  it('is a valid PMTiles v3 archive of vector tiles', async () => {
    const header = await reader.getHeader();
    expect(header.specVersion).toBe(3);
    expect(header.tileType).toBe(1); // Mvt
    expect(header.tileCompression).toBe(2); // gzip
    expect(header.minZoom).toBe(14);
    expect(header.maxZoom).toBe(14);
    expect(header.numTileEntries).toBe(3);
  });

  it('returns each tile byte for byte (the reader gunzips it)', async () => {
    for (const [x, y, file] of [
      [8185, 5451, '14-8185-5451.pbf.gz'],
      [8184, 5443, '14-8184-5443.pbf.gz'],
      [8191, 5450, '14-8191-5450.pbf.gz'],
    ] as const) {
      const got = await reader.getZxy(14, x, y);
      expect(got, file).toBeDefined();
      expect(Buffer.from(got!.data).equals(gunzipSync(tile(file)))).toBe(true);
    }
  });

  it('has no tile for a place it does not cover', async () => {
    expect(await reader.getZxy(14, 1, 1)).toBeUndefined();
  });

  it('refuses an empty archive', () => {
    expect(() => buildPmtiles([])).toThrow();
  });
});
