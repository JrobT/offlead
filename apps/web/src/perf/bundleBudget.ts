import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';

/**
 * What the first screen has to download (SPEC §13: app shell JS <= 150 KB gzip;
 * the map, Rive and the share renderer are lazy chunks). Works on a built
 * `dist` folder, so the check is the real output, not a guess from the source.
 */
export const SHELL_BUDGET_BYTES = 150 * 1000;

export interface ChunkSize {
  /** File name under `assets/`. */
  file: string;
  /** Minified size in bytes. */
  raw: number;
  /** Gzip size in bytes (same level as Vite's own report). */
  gzip: number;
}

/** The URLs the app's index.html loads before the first screen can run: its module script and preloads. */
export function indexEntries(html: string): string[] {
  const found = new Set<string>();
  for (const tag of html.match(/<(?:script|link)\b[^>]*>/g) ?? []) {
    const isModuleScript = /<script\b[^>]*type="module"/.test(tag);
    const isPreload = /<link\b[^>]*rel="modulepreload"/.test(tag);
    if (!isModuleScript && !isPreload) continue;
    const url = /(?:src|href)="([^"]+)"/.exec(tag)?.[1];
    if (url) found.add(url.replace(/^\//, ''));
  }
  return [...found];
}

/** Static imports of a chunk (`import … from "./x.js"`, `import "./x.js"`), not `import()`. */
export function staticImports(code: string): string[] {
  const found: string[] = [];
  const pattern =
    /(?:^|[;}\n])\s*(?:import|export)\s*(?:[^"'();]*?\bfrom\s*)?["']\.\/([^"']+\.js)["']/g;
  for (const match of code.matchAll(pattern)) if (match[1]) found.push(match[1]);
  return found;
}

/**
 * Every JS file the app's first load runs: the entry script and all it
 * imports statically, however deep. Dynamic `import()` targets are left out.
 */
export function shellChunks(distDir: string): ChunkSize[] {
  const html = readFileSync(path.join(distDir, 'index.html'), 'utf8');
  const queue = indexEntries(html).filter((url) => url.endsWith('.js'));
  const seen = new Set<string>();
  const sizes: ChunkSize[] = [];
  while (queue.length > 0) {
    const url = queue.shift() as string;
    const file = url.replace(/^assets\//, '');
    if (seen.has(file)) continue;
    seen.add(file);
    const code = readFileSync(path.join(distDir, 'assets', file));
    sizes.push({ file, raw: code.length, gzip: gzipSync(code).length });
    queue.push(...staticImports(code.toString('utf8')));
  }
  return sizes.sort((a, b) => b.gzip - a.gzip);
}

/** Every JS file in `assets/`, for the table in docs/perf.md. */
export function allChunks(distDir: string): ChunkSize[] {
  const dir = path.join(distDir, 'assets');
  const names = readdirSync(dir).filter((n) => /\.m?js$/.test(n));
  return names
    .map((file) => {
      const code = readFileSync(path.join(dir, file));
      return { file, raw: code.length, gzip: gzipSync(code).length };
    })
    .sort((a, b) => b.gzip - a.gzip);
}

export const total = (chunks: ChunkSize[], key: 'raw' | 'gzip'): number =>
  chunks.reduce((sum, c) => sum + c[key], 0);

export const kb = (bytes: number): string => (bytes / 1000).toFixed(1);
