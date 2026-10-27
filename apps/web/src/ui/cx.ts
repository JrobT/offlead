/** Joins class names, skipping falsy values. */
export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

/** DESIGN.md §6: 2px accent outline, 2px offset, never removed. */
export const focusRing =
  'outline-none focusring:outline-solid focusring:outline-2 focusring:outline-offset-2 focusring:outline-accent';

/**
 * Gallery-only: forces a state so it can be shown next to the others. Real
 * screens never pass it.
 */
export type DemoState = 'hover' | 'pressed' | 'focus';
