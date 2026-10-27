import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// DESIGN.md: "Never use a raw hex value in components." Tokens live in
// styles/tokens.css; everything else under src/ (components, features, dev
// pages) must use token classes (bg-primary, text-text-muted, ...). ESLint
// belongs to the Orchestrator, so this test is what enforces the rule.

const HEX = /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![0-9a-zA-Z_-])/;
const FUNCTIONAL = /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(/i;
const HEX_NUMBER = /\b0x[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?\b/;

const TEXT_FILES = /\.(?:tsx?|jsx?|css|svg|html|json)$/;
const TEST_FILES = /\.test\.(?:tsx?|jsx?)$/;
const srcRoot = path.resolve(import.meta.dirname, '..');
const tokensFile = path.join(srcRoot, 'styles', 'tokens.css');
// MapLibre style JSON cannot read CSS variables, so the forked map styles hold the
// DESIGN.md map tokens as literals. src/lib/map/style.test.ts proves they equal
// DESIGN.md and tokens.css, and that no other colour is in them.
const MAP_STYLES = /[\\/]lib[\\/]map[\\/]style-(?:light|dark)\.json$/;

function walk(dir: string): string[] {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return [];
  }
  return entries.flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return walk(full);
    return TEXT_FILES.test(name) &&
      !TEST_FILES.test(name) &&
      full !== tokensFile &&
      !MAP_STYLES.test(full)
      ? [full]
      : [];
  });
}

/** Removes comments and the false positives (HTML entities, in-page links). */
function clean(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/(^|[\s;{}(),])\/\/.*$/gm, '$1')
    .replace(/&#x?[0-9a-fA-F]+;/g, '')
    .replace(/href\s*=\s*(?:"#[^"]*"|'#[^']*'|\{\s*["'`]#[^}]*\})/g, 'href=""');
}

export function findColourLiterals(source: string): string[] {
  return clean(source)
    .split('\n')
    .flatMap((line) =>
      HEX.test(line) || FUNCTIONAL.test(line) || HEX_NUMBER.test(line) ? [line.trim()] : [],
    );
}

describe('no raw colours outside tokens.css', () => {
  // Built from parts so this file does not contain a literal itself.
  const h = '#';

  it('flags hex, functional and 0x colour literals', () => {
    expect(findColourLiterals(`bg-[${h}14532D]`)).toHaveLength(1);
    expect(findColourLiterals(`color: ${h}fff;`)).toHaveLength(1);
    expect(findColourLiterals(`${h}0C141066`)).toHaveLength(1);
    expect(findColourLiterals('bg-[rgb(20,83,45)]')).toHaveLength(1);
    expect(findColourLiterals('style={{ color: "rgba(0,0,0,.5)" }}')).toHaveLength(1);
    expect(findColourLiterals('color: hsl(140 60% 20%)')).toHaveLength(1);
    expect(findColourLiterals('fill: oklch(0.5 0.1 150)')).toHaveLength(1);
    expect(findColourLiterals('const c = 0x14532d;')).toHaveLength(1);
  });

  it('ignores comments, entities and in-page links', () => {
    expect(findColourLiterals(`/* ${h}14532D */ a`)).toEqual([]);
    expect(findColourLiterals(`// was ${h}14532D`)).toEqual([]);
    expect(findColourLiterals(`<!-- ${h}14532D -->`)).toEqual([]);
    expect(findColourLiterals(`text &${h}169; &${h}x1F436;`)).toEqual([]);
    expect(findColourLiterals(`<a href="${h}main">skip</a>`)).toEqual([]);
    expect(findColourLiterals(`<a href="${h}fff">x</a>`)).toEqual([]);
    expect(findColourLiterals('bg-primary text-on-primary')).toEqual([]);
    expect(findColourLiterals('color-mix(in srgb, var(--ol-text) 4%)')).toEqual([]);
  });

  it('finds none in src (except styles/tokens.css and test files)', () => {
    const files = walk(srcRoot);
    expect(files.length).toBeGreaterThan(5);
    const offenders = files.flatMap((file) =>
      findColourLiterals(readFileSync(file, 'utf8')).map(
        (line) => `${path.relative(srcRoot, file)}  ${line}`,
      ),
    );
    expect(offenders).toEqual([]);
  });
});
