// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { readPostcodeRelease } from '../../vite.postcodes';

const dirs: string[] = [];
function pcDir(releases: Record<string, unknown>): string {
  const dir = mkdtempSync(join(tmpdir(), 'pc-'));
  dirs.push(dir);
  for (const [name, index] of Object.entries(releases)) {
    mkdirSync(join(dir, name));
    writeFileSync(join(dir, name, 'index.json'), JSON.stringify(index));
  }
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('the postcode release the build ships (vite.postcodes.ts)', () => {
  it('reads the one built release and its areas', () => {
    const dir = pcDir({ '2026-08-abcd1234': { release: '2026-08-abcd1234', areas: ['BT', 'SW'] } });
    expect(readPostcodeRelease(dir)).toEqual({ release: '2026-08-abcd1234', areas: ['BT', 'SW'] });
  });

  it('is null when nothing is built (dev, tests, CI)', () => {
    expect(readPostcodeRelease(join(tmpdir(), 'no-such-pc-dir'))).toBeNull();
    expect(readPostcodeRelease(pcDir({}))).toBeNull();
  });

  it('refuses two releases side by side, or an index that does not match its folder', () => {
    expect(() =>
      readPostcodeRelease(
        pcDir({ a: { release: 'a', areas: ['SW'] }, b: { release: 'b', areas: ['SW'] } }),
      ),
    ).toThrow(/2 postcode releases/);
    expect(() => readPostcodeRelease(pcDir({ a: { release: 'b', areas: ['SW'] } }))).toThrow(
      /does not describe/,
    );
    expect(() => readPostcodeRelease(pcDir({ a: { release: 'a', areas: [] } }))).toThrow();
  });
});
