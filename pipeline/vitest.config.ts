import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['lib/**/*.test.ts', 'spikes/**/*.test.ts'],
    exclude: ['out/**', 'node_modules/**'],
  },
});
