import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// DESIGN.md: "Never use a raw hex value in components." Tokens live in
// styles/tokens.css; everything in src/ui and src/features must use token
// classes (bg-primary, text-text-muted, ...). ESLint belongs to the
// Orchestrator, so this test is what enforces the rule.

const HEX = /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![0-9a-zA-Z_-])/g;
const TEXT_FILES = /\.(?:tsx?|jsx?|css|svg|html|json)$/;
const srcRoot = path.resolve(import.meta.dirname, '..');

function walk(dir: string): string[] {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return []; // e.g. src/features does not exist yet
  }
  return entries.flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return walk(full);
    return TEXT_FILES.test(name) ? [full] : [];
  });
}

describe('no raw hex colours in components', () => {
  it('the pattern catches hex literals', () => {
    // Built from parts so this file does not contain a literal itself.
    const h = '#';
    expect(`bg-[${h}14532D]`.match(HEX)).toHaveLength(1);
    expect(`color: ${h}fff;`.match(HEX)).toHaveLength(1);
    expect(`${h}0C141066`.match(HEX)).toHaveLength(1);
    expect('bg-primary text-on-primary'.match(HEX)).toBeNull();
  });

  it('finds no hex literals in src/ui or src/features', () => {
    const files = [...walk(path.join(srcRoot, 'ui')), ...walk(path.join(srcRoot, 'features'))];
    expect(files.length).toBeGreaterThan(0);
    const offenders = files.flatMap((file) =>
      readFileSync(file, 'utf8')
        .split('\n')
        .flatMap((line, i) =>
          new RegExp(HEX.source).test(line)
            ? [`${path.relative(srcRoot, file)}:${i + 1}  ${line.trim()}`]
            : [],
        ),
    );
    expect(offenders).toEqual([]);
  });
});
