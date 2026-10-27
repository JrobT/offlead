// Types for fork-style.mjs, so style.test.ts can import it.
export const snapshotFile: string;
export function build(base: unknown, theme: 'light' | 'dark'): unknown;
export function buildStyles(base: unknown): { light: unknown; dark: unknown };
