import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ACCESS_FILE,
  configuredDogData,
  DATA_BASE_STORAGE_KEY,
  dogDataUrls,
  GREEN_FILE,
  isBucketHost,
  PINS_FILE,
} from './config';

afterEach(() => {
  localStorage.clear();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('dogDataUrls: where the dog data is read from', () => {
  it('has no URLs without a base (no pins, no requests)', () => {
    expect(dogDataUrls(undefined)).toBeNull();
    expect(dogDataUrls(null)).toBeNull();
    expect(dogDataUrls('')).toBeNull();
    expect(dogDataUrls('   ')).toBeNull();
  });

  it('joins the archive names to the base, with or without a trailing slash', () => {
    const urls = {
      pins: `https://data.example.test/dog/${PINS_FILE}`,
      green: `https://data.example.test/dog/${GREEN_FILE}`,
      access: `https://data.example.test/dog/${ACCESS_FILE}`,
      host: 'data.example.test',
    };
    expect(dogDataUrls('https://data.example.test/dog')).toEqual(urls);
    expect(dogDataUrls('https://data.example.test/dog/')).toEqual(urls);
    expect(dogDataUrls('https://data.example.test/dog///')).toEqual(urls);
  });

  it('reads a relative base (a Vite-served or stubbed path in development) against the page', () => {
    expect(dogDataUrls('/dev-data', 'http://localhost:5178/walk/loops')).toEqual({
      pins: `http://localhost:5178/dev-data/${PINS_FILE}`,
      green: `http://localhost:5178/dev-data/${GREEN_FILE}`,
      access: `http://localhost:5178/dev-data/${ACCESS_FILE}`,
      host: 'localhost:5178',
    });
  });

  it('refuses the bucket itself, however it is spelled', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    for (const base of [
      'https://offlead-data.0123456789abcdef.r2.cloudflarestorage.com',
      'https://0123456789abcdef.r2.cloudflarestorage.com/offlead-data',
      'https://pub-0123456789abcdef.r2.dev',
      'https://PUB-0123456789ABCDEF.R2.DEV/x',
    ]) {
      expect(dogDataUrls(base), base).toBeNull();
    }
    // A cached path of our own that merely mentions r2 is fine.
    expect(dogDataUrls('https://r2.example.test/data')).not.toBeNull();
    expect(isBucketHost('r2.dev')).toBe(true);
    expect(isBucketHost('notr2.dev')).toBe(false);
    expect(isBucketHost('data.example.test')).toBe(false);
  });

  it('refuses a base that is not http(s) or not a URL', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(dogDataUrls('file:///tmp/data')).toBeNull();
    expect(dogDataUrls('s3://bucket/data')).toBeNull();
    expect(dogDataUrls('http://')).toBeNull();
  });
});

describe('configuredDogData', () => {
  it('is null with nothing configured: no pins and no requests', () => {
    vi.stubEnv('VITE_DATA_BASE', '');
    expect(configuredDogData()).toBeNull();
  });

  it('reads VITE_DATA_BASE', () => {
    vi.stubEnv('VITE_DATA_BASE', 'https://data.example.test/dog');
    expect(configuredDogData()?.pins).toBe(`https://data.example.test/dog/${PINS_FILE}`);
  });

  it('lets a development build override it from localStorage (the e2e tests do)', () => {
    vi.stubEnv('VITE_DATA_BASE', 'https://data.example.test/dog');
    localStorage.setItem(DATA_BASE_STORAGE_KEY, 'https://other.example.test/fixture');
    expect(configuredDogData()?.host).toBe('other.example.test');
  });

  it('ignores the override in a production build', () => {
    vi.stubEnv('DEV', false);
    vi.stubEnv('VITE_DATA_BASE', 'https://data.example.test/dog');
    localStorage.setItem(DATA_BASE_STORAGE_KEY, 'https://other.example.test/fixture');
    expect(configuredDogData()?.host).toBe('data.example.test');
  });
});
