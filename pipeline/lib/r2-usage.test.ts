import { describe, expect, it } from 'vitest';
import { judge, monthToDate, operationClass, R2_FREE, summarise } from './r2-usage';

const op = (actionType: string, requests: number, bucketName = 'offlead-data') => ({
  sum: { requests },
  dimensions: { actionType, bucketName },
});
const day = (date: string, payloadSize: number, bucketName = 'offlead-data') => ({
  max: { payloadSize, metadataSize: 100 },
  dimensions: { bucketName, date },
});

describe('operationClass', () => {
  it('sorts reads, writes and free calls as R2 bills them', () => {
    expect(operationClass('GetObject')).toBe('B');
    expect(operationClass('HeadObject')).toBe('B');
    expect(operationClass('PutObject')).toBe('A');
    expect(operationClass('UploadPart')).toBe('A');
    expect(operationClass('ListObjects')).toBe('A');
    expect(operationClass('DeleteObject')).toBe('free');
    expect(operationClass('AbortMultipartUpload')).toBe('free');
  });

  it('counts an action type it does not know as Class A, the dearer class', () => {
    expect(operationClass('SomeNewOperation')).toBe('A');
  });
});

describe('monthToDate', () => {
  it('runs from the first of the UTC month to today', () => {
    expect(monthToDate(new Date('2026-10-30T23:59:00Z'))).toEqual({
      start: '2026-10-01',
      end: '2026-10-30',
    });
    expect(monthToDate(new Date('2026-11-01T00:10:00Z'))).toEqual({
      start: '2026-11-01',
      end: '2026-11-01',
    });
  });
});

describe('summarise', () => {
  it('adds every bucket (the free tier is per account) and skips free calls', () => {
    const usage = summarise({
      data: {
        viewer: {
          accounts: [
            {
              ops: [
                op('PutObject', 2),
                op('UploadPart', 30),
                op('GetObject', 900),
                op('DeleteObject', 5),
                op('ListBuckets', 4, ''),
                op('GetObject', 100, 'other'),
              ],
              storage: [
                day('2026-10-29', 1000),
                day('2026-10-29', 500, 'other'),
                day('2026-10-30', 400),
              ],
            },
          ],
        },
      },
      errors: null,
    });
    expect(usage.classA).toBe(36);
    expect(usage.classB).toBe(1000);
    expect(usage.peakStorageBytes).toBe(1700);
    expect(usage.byBucket['(account)']).toEqual({ A: 4, B: 0 });
  });

  it('throws on a GraphQL error or a missing account, so the job fails loudly', () => {
    expect(() => summarise({ errors: [{ message: 'not authorized' }] })).toThrow(/not authorized/);
    expect(() => summarise({ data: { viewer: { accounts: [] } } })).toThrow(/no account/);
  });

  it('reads an empty month as zero', () => {
    const usage = summarise({ data: { viewer: { accounts: [{ ops: [], storage: [] }] } } });
    expect(usage).toMatchObject({ classA: 0, classB: 0, peakStorageBytes: 0 });
  });
});

describe('judge', () => {
  it('flags a measure at half its free allowance, and not below', () => {
    const lines = judge({
      classA: R2_FREE.classA / 2,
      classB: R2_FREE.classB / 2 - 1,
      peakStorageBytes: 0,
      byBucket: {},
    });
    expect(lines.map((l) => l.over)).toEqual([true, false, false]);
  });
});
