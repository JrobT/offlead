import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { checkPublishDir, type PublishManifest } from './publish-guard';

const manifest = JSON.parse(
  readFileSync(new URL('../publish-files.json', import.meta.url), 'utf8'),
) as PublishManifest;

const MiB = 1024 * 1024;
const good = [
  { name: 'pins-gb.pmtiles', size: 6.4 * MiB },
  { name: 'green-gb.pmtiles', size: 590 * MiB },
  { name: 'counts.json', size: 479 },
  { name: 'counts-gb.table.txt', size: 556 },
];

describe('publish-files.json', () => {
  it('lists the two GB layers (served) and the baseline (never served)', () => {
    expect(manifest.files.map((f) => [f.key, f.serve])).toEqual([
      ['pins-gb.pmtiles', true],
      ['green-gb.pmtiles', true],
      ['counts-gb.json', false],
    ]);
  });

  it('keeps everything well inside the 10 GB-month R2 free storage, even with two copies', () => {
    const sum = manifest.files.reduce((n, f) => n + f.maxBytes, 0);
    expect(sum).toBeLessThanOrEqual(manifest.maxTotalBytes);
    expect(2 * manifest.maxTotalBytes).toBeLessThan(10 * 1000 ** 3);
  });
});

describe('checkPublishDir', () => {
  it('passes a normal GB build (the sizes of the 2026-10-27 local build)', () => {
    const r = checkPublishDir(good, manifest);
    expect(r.errors).toEqual([]);
    expect(r.ok).toBe(true);
  });

  it('fails on a file over its cap', () => {
    const r = checkPublishDir(
      good.map((e) => (e.name === 'pins-gb.pmtiles' ? { ...e, size: 65 * MiB } : e)),
      manifest,
    );
    expect(r.ok).toBe(false);
    expect(r.errors.join()).toMatch(/pins-gb\.pmtiles is 65\.0 MiB, over its 64\.0 MiB cap/);
  });

  it('fails on a missing or empty file', () => {
    expect(checkPublishDir(good.slice(1), manifest).errors).toEqual(['pins-gb.pmtiles is missing']);
    const empty = good.map((e) => (e.name === 'counts.json' ? { ...e, size: 0 } : e));
    expect(checkPublishDir(empty, manifest).errors).toEqual(['counts.json is empty']);
  });

  it('fails on an unexpected PMTiles file (a region build, a new layer)', () => {
    const r = checkPublishDir(
      [...good, { name: 'pins-gb-greater-london.pmtiles', size: MiB }],
      manifest,
    );
    expect(r.ok).toBe(false);
    expect(r.errors.join()).toMatch(/pins-gb-greater-london\.pmtiles is not in/);
  });

  it('fails when the total passes the cap even if each file is under its own', () => {
    const r = checkPublishDir(good, { ...manifest, maxTotalBytes: 500 * MiB });
    expect(r.errors.join()).toMatch(/total/);
  });
});
