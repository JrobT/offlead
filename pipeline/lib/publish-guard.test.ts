import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  checkPublishDir,
  type PublishManifest,
  UPLOAD_PART_BYTES,
  uploadPlan,
} from './publish-guard';

const manifest = JSON.parse(
  readFileSync(new URL('../publish-files.json', import.meta.url), 'utf8'),
) as PublishManifest;

const MiB = 1024 * 1024;
const good = [
  { name: 'pins-gb.pmtiles', size: 6.4 * MiB },
  { name: 'green-gb.pmtiles', size: 590 * MiB },
  // The 2026-10 open access land build (T41): 2,019,789 bytes.
  { name: 'access-gb.pmtiles', size: 2_019_789 },
  { name: 'counts.json', size: 479 },
  { name: 'counts-gb.table.txt', size: 556 },
];

describe('publish-files.json', () => {
  it('lists the three GB layers (served) and the baseline (never served)', () => {
    expect(manifest.files.map((f) => [f.key, f.serve])).toEqual([
      ['pins-gb.pmtiles', true],
      ['green-gb.pmtiles', true],
      ['access-gb.pmtiles', true],
      ['counts-gb.json', false],
    ]);
  });

  it('caps the open access land archive at 8 MiB, four times the 2026-10 build', () => {
    const access = manifest.files.find((f) => f.key === 'access-gb.pmtiles');
    expect(access?.maxBytes).toBe(8 * MiB);
    expect(access?.maxBytes).toBeGreaterThan(3 * 2_019_789);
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
    expect(
      checkPublishDir(
        good.filter((e) => e.name !== 'access-gb.pmtiles'),
        manifest,
      ).errors,
    ).toEqual(['access-gb.pmtiles is missing']);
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

describe('uploadPlan', () => {
  it('uploads the served tiles first and the baseline last', () => {
    expect(uploadPlan(good, manifest).map((s) => s.key)).toEqual([
      'pins-gb.pmtiles',
      'green-gb.pmtiles',
      'access-gb.pmtiles',
      'counts-gb.json',
    ]);
  });

  it('puts small files whole and splits large ones, counting Class A operations', () => {
    const plan = uploadPlan(good, manifest);
    expect(plan[0]).toMatchObject({ parts: 0, classA: 1 });
    // 590 MiB in 16 MiB parts: 37 parts, plus create and complete.
    expect(plan[1]).toMatchObject({ parts: 37, classA: 39 });
    expect(plan[2]).toMatchObject({ source: 'access-gb.pmtiles', parts: 0, classA: 1 });
    expect(plan[3]).toMatchObject({ source: 'counts.json', parts: 0, classA: 1 });
  });

  it("keeps every part inside the 32 MiB Workers RPC limit and over R2's 5 MiB minimum", () => {
    expect(UPLOAD_PART_BYTES).toBeLessThanOrEqual(32 * MiB);
    expect(UPLOAD_PART_BYTES).toBeGreaterThanOrEqual(5 * MiB);
  });

  it('keeps a publish at the caps far under the 1M free Class A a month, even daily', () => {
    const atCaps = manifest.files.map((f) => ({ name: f.source, size: f.maxBytes }));
    const perPublish = uploadPlan(atCaps, manifest).reduce((n, s) => n + s.classA, 0);
    expect(perPublish).toBeLessThan(200);
    expect(31 * perPublish).toBeLessThan(500_000);
  });
});
