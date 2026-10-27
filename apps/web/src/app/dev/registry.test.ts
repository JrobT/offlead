import type { ComponentType } from 'react';
import { describe, expect, it } from 'vitest';
import { buildDevRegistry, devPageName, devRegistry, findDevPage } from './registry';

const page = (): Promise<{ default: ComponentType }> => Promise.resolve({ default: () => null });

describe('devPageName', () => {
  it('turns PascalCase files into kebab-case URL segments', () => {
    expect(devPageName('../../dev/Ui.tsx')).toBe('ui');
    expect(devPageName('../../dev/Record.tsx')).toBe('record');
    expect(devPageName('../../dev/ShareRenderer.tsx')).toBe('share-renderer');
    expect(devPageName('MapStyle.tsx')).toBe('map-style');
    expect(devPageName('../../dev/UIKit.tsx')).toBe('ui-kit');
  });
});

describe('buildDevRegistry', () => {
  const modules = {
    '../../dev/Record.tsx': page,
    '../../dev/ShareRenderer.tsx': page,
    '../../dev/Ui.tsx': page,
    '../../dev/Ui.test.tsx': page,
    '../../dev/notes.ts': page,
  };

  it('lists one page per file, sorted, without tests or non-pages', () => {
    const entries = buildDevRegistry(modules, true);
    expect(entries.map((e) => e.name)).toEqual(['record', 'share-renderer', 'ui']);
    expect(entries.map((e) => e.file)).toEqual(['Record.tsx', 'ShareRenderer.tsx', 'Ui.tsx']);
  });

  it('is empty when dev pages are off (production builds)', () => {
    expect(buildDevRegistry(modules, false)).toEqual([]);
  });
});

describe('the real registry (src/dev)', () => {
  it('finds the gallery and the recording spike without any routing edit', () => {
    expect(devRegistry.map((e) => e.name)).toEqual(expect.arrayContaining(['record', 'ui']));
    expect(findDevPage('ui')?.file).toBe('Ui.tsx');
    expect(findDevPage('record')?.file).toBe('Record.tsx');
    expect(findDevPage('nope')).toBeUndefined();
  });
});
