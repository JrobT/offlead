// Lessons (2026-10-27, APK): release builds must never log coordinates. The
// Android sources may log only through WalkRecorderService.debugLog, which is
// gated on BuildConfig.DEBUG, and never with a coordinate in the message.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const javaDir = path.resolve(import.meta.dirname, '../../../android/app/src/main/java/app/offlead');
const sources = readdirSync(javaDir)
  .filter((name) => name.endsWith('.java'))
  .map((name) => ({ name, text: readFileSync(path.join(javaDir, name), 'utf8') }));

/** The argument text of every call to `fn(` in `text` (balanced parentheses). */
function callArguments(text: string, fn: string): string[] {
  const out: string[] = [];
  for (let i = text.indexOf(`${fn}(`); i >= 0; i = text.indexOf(`${fn}(`, i + 1)) {
    let depth = 0;
    let j = i + fn.length;
    for (; j < text.length; j++) {
      if (text[j] === '(') depth++;
      else if (text[j] === ')' && --depth === 0) break;
    }
    out.push(text.slice(i + fn.length + 1, j));
  }
  return out;
}

describe('Android logging', () => {
  it('finds the sources', () => {
    expect(sources.map((s) => s.name)).toEqual(
      expect.arrayContaining(['WalkRecorderService.java', 'WalkRecorderPlugin.java']),
    );
  });

  it('logs only through debugLog, which is debug-only', () => {
    for (const { name, text } of sources) {
      const direct =
        text.match(/\b(?:Log|android\.util\.Log)\.[vdiwe]\(|System\.(?:out|err)\.print/g) ?? [];
      if (name === 'WalkRecorderService.java') {
        expect(direct).toHaveLength(1);
        expect(text).toMatch(
          /static void debugLog\(String message\) \{\s*if \(BuildConfig\.DEBUG\) Log\.i\(/,
        );
      } else {
        expect(direct, name).toEqual([]);
      }
    }
  });

  it('never puts a coordinate in a log line', () => {
    for (const { name, text } of sources) {
      for (const args of callArguments(text, 'debugLog')) {
        expect(args, `${name}: debugLog(${args})`).not.toMatch(
          /getLatitude|getLongitude|\blat\b|\blng\b|\blocation\b|toJson|line\(/i,
        );
      }
    }
  });
});
