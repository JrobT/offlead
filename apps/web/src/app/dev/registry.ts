import { lazy, type ComponentType, type LazyExoticComponent } from 'react';

/**
 * The dev-page registry. Every `src/dev/<Name>.tsx` with a default export is
 * served at `/dev/<name>` (PascalCase becomes kebab-case: `ShareRenderer.tsx`
 * is `/dev/share-renderer`). Builders add a file; nobody edits routing.
 *
 * Production builds leave dev pages out entirely: with the flag off, the glob
 * below is dead code, so the pages aren't even emitted as chunks. To put them
 * in a device build for testing, set `VITE_DEV_PAGES=true` when building.
 */
export interface DevPageEntry {
  /** URL segment, e.g. 'ui' or 'share-renderer'. */
  name: string;
  /** Path of the source file, relative to src/dev. */
  file: string;
  Component: LazyExoticComponent<ComponentType>;
}

type Loader = () => Promise<{ default: ComponentType }>;

export const devPagesEnabled: boolean =
  import.meta.env.DEV || import.meta.env.VITE_DEV_PAGES === 'true';

/** 'ShareRenderer' -> 'share-renderer', 'UI' -> 'ui', 'Map2d' -> 'map2d'. */
export function devPageName(file: string): string {
  const base = file.split('/').pop() ?? file;
  return base
    .replace(/\.tsx$/, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1-$2')
    .toLowerCase();
}

/** Turns a glob result into sorted entries. Tests pass their own glob. */
export function buildDevRegistry(
  modules: Record<string, Loader>,
  enabled: boolean = devPagesEnabled,
): DevPageEntry[] {
  if (!enabled) return [];
  return Object.entries(modules)
    .filter(([file]) => /\.tsx$/.test(file) && !/\.(test|spec)\.tsx$/.test(file))
    .map(([file, load]) => ({
      name: devPageName(file),
      file: file.split('/').pop() ?? file,
      Component: lazy(load),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

const globbed: Record<string, Loader> = devPagesEnabled
  ? import.meta.glob<{ default: ComponentType }>([
      '../../dev/*.tsx',
      '!../../dev/*.{test,spec}.tsx',
    ])
  : {};

export const devRegistry: DevPageEntry[] = buildDevRegistry(globbed);

export function findDevPage(name: string | undefined): DevPageEntry | undefined {
  return devRegistry.find((entry) => entry.name === name);
}
