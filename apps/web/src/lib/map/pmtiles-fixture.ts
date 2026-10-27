// Test support: builds a tiny PMTiles v3 archive from a few vector tiles, so the
// e2e test can exercise the real `pmtiles://` fallback without a 2 GB planet
// extract (and without committing a .pmtiles file, which .gitignore excludes).
// Never imported by app code.
import { zxyToTileId } from 'pmtiles';

export interface FixtureTile {
  z: number;
  x: number;
  y: number;
  /** The tile exactly as stored: gzip-compressed MVT. */
  data: Uint8Array;
}

const HEADER_BYTES = 127;
const COMPRESSION_NONE = 1;
const COMPRESSION_GZIP = 2;
const TILE_TYPE_MVT = 1;

function varint(value: number, out: number[]): void {
  let v = value;
  while (v >= 0x80) {
    out.push((v % 0x80) | 0x80);
    v = Math.floor(v / 0x80);
  }
  out.push(v);
}

/** Directory, uncompressed: counts, tile-id deltas, run lengths, lengths, offsets. */
function directory(entries: { tileId: number; offset: number; length: number }[]): Uint8Array {
  const out: number[] = [];
  varint(entries.length, out);
  let last = 0;
  for (const e of entries) {
    varint(e.tileId - last, out);
    last = e.tileId;
  }
  for (let i = 0; i < entries.length; i++) varint(1, out);
  for (const e of entries) varint(e.length, out);
  entries.forEach((e, i) => {
    const prev = entries[i - 1];
    // 0 means "directly after the previous tile"; otherwise offset + 1.
    varint(prev && e.offset === prev.offset + prev.length ? 0 : e.offset + 1, out);
  });
  return Uint8Array.from(out);
}

export function buildPmtiles(tiles: FixtureTile[]): Uint8Array {
  if (tiles.length === 0) throw new Error('A PMTiles archive needs at least one tile');
  const sorted = tiles
    .map((t) => ({ ...t, tileId: zxyToTileId(t.z, t.x, t.y) }))
    .sort((a, b) => a.tileId - b.tileId);

  let offset = 0;
  const entries = sorted.map((t) => {
    const entry = { tileId: t.tileId, offset, length: t.data.length };
    offset += t.data.length;
    return entry;
  });
  const root = directory(entries);
  const metadata = new TextEncoder().encode(JSON.stringify({ name: 'Offlead fixture' }));
  const dataLength = offset;

  const rootOffset = HEADER_BYTES;
  const metadataOffset = rootOffset + root.length;
  const dataOffset = metadataOffset + metadata.length;
  const file = new Uint8Array(dataOffset + dataLength);
  const view = new DataView(file.buffer);

  file.set(new TextEncoder().encode('PMTiles'), 0);
  view.setUint8(7, 3);
  const u64 = (at: number, value: number) => view.setBigUint64(at, BigInt(value), true);
  u64(8, rootOffset);
  u64(16, root.length);
  u64(24, metadataOffset);
  u64(32, metadata.length);
  u64(40, 0); // no leaf directories
  u64(48, 0);
  u64(56, dataOffset);
  u64(64, dataLength);
  u64(72, tiles.length);
  u64(80, tiles.length);
  u64(88, tiles.length);
  view.setUint8(96, 1); // clustered
  view.setUint8(97, COMPRESSION_NONE); // directories
  view.setUint8(98, COMPRESSION_GZIP); // tiles
  view.setUint8(99, TILE_TYPE_MVT);
  const zooms = tiles.map((t) => t.z);
  view.setUint8(100, Math.min(...zooms));
  view.setUint8(101, Math.max(...zooms));
  // Bounds and centre: the whole world is a safe, valid claim for a fixture.
  view.setInt32(102, -1_800_000_000, true);
  view.setInt32(106, -850_000_000, true);
  view.setInt32(110, 1_800_000_000, true);
  view.setInt32(114, 850_000_000, true);
  view.setUint8(118, Math.max(...zooms));
  view.setInt32(119, 0, true);
  view.setInt32(123, 0, true);

  file.set(root, rootOffset);
  file.set(metadata, metadataOffset);
  let at = dataOffset;
  for (const t of sorted) {
    file.set(t.data, at);
    at += t.data.length;
  }
  return file;
}
