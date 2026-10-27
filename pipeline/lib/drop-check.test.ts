import { describe, expect, it } from 'vitest';
import { checkDrops, formatTable } from './drop-check';

const baseline = { water: 500, dog_bin: 1000, dog_park: 80 };

describe('checkDrops', () => {
  it('passes unchanged and growing counts', () => {
    const rows = checkDrops(baseline, { water: 500, dog_bin: 1200, dog_park: 80 });
    expect(rows.some((r) => r.failed)).toBe(false);
  });

  it('allows a drop of exactly 20%', () => {
    const rows = checkDrops(baseline, { water: 400, dog_bin: 800, dog_park: 64 });
    expect(rows.some((r) => r.failed)).toBe(false);
  });

  it('fails a category that drops by more than 20%', () => {
    const rows = checkDrops(baseline, { water: 500, dog_bin: 799, dog_park: 80 });
    expect(rows.filter((r) => r.failed).map((r) => r.category)).toEqual(['dog_bin']);
  });

  it('fails a simulated 30% drop in every category', () => {
    const dropped = Object.fromEntries(Object.entries(baseline).map(([k, v]) => [k, v * 0.7]));
    const rows = checkDrops(baseline, dropped);
    expect(rows.every((r) => r.failed)).toBe(true);
  });

  it('ignores a big percentage drop below the absolute floor', () => {
    // dog_pub 40 -> 31: -22.5%, but only 9 features.
    expect(checkDrops({ dog_pub: 40 }, { dog_pub: 31 }).some((r) => r.failed)).toBe(false);
    // 10 features is enough to count.
    expect(checkDrops({ dog_pub: 40 }, { dog_pub: 30 }).some((r) => r.failed)).toBe(true);
    expect(checkDrops({ dog_pub: 8 }, { dog_pub: 0 }).some((r) => r.failed)).toBe(false);
  });

  it('fails a category that vanished', () => {
    const rows = checkDrops(baseline, { water: 500, dog_bin: 1000 });
    expect(rows.find((r) => r.category === 'dog_park')).toMatchObject({ current: 0, failed: true });
  });

  it('never fails without a baseline, or for a new or zero-baseline category', () => {
    expect(checkDrops(null, { water: 1 }).some((r) => r.failed)).toBe(false);
    expect(checkDrops({ water: 0 }, { water: 0, bin: 5 }).some((r) => r.failed)).toBe(false);
  });

  it('prints a table with FAIL rows', () => {
    const table = formatTable(checkDrops(baseline, { water: 100, dog_bin: 1000, dog_park: 80 }));
    expect(table).toMatch(/water\s+500\s+100\s+-80.0%\s+FAIL/);
    expect(table).toMatch(/dog_bin\s+1000\s+1000\s+0.0%\s+ok/);
  });
});
