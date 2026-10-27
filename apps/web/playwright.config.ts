import { defineConfig, devices } from '@playwright/test';

const port = Number(process.env.PORT ?? 5173);
const baseURL = `http://localhost:${port}`;

export default defineConfig({
  testDir: 'e2e',
  workers: 4,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: { baseURL, video: 'on', trace: 'on', screenshot: 'on' },
  projects: [
    { name: 'mobile-light', use: { ...devices['Pixel 7'], colorScheme: 'light' } },
    { name: 'mobile-dark', use: { ...devices['Pixel 7'], colorScheme: 'dark' } },
    {
      name: 'mobile-reduced-motion',
      use: { ...devices['Pixel 7'], contextOptions: { reducedMotion: 'reduce' } },
    },
    { name: 'desktop-light', use: { ...devices['Desktop Chrome'], colorScheme: 'light' } },
  ],
  webServer: {
    command: `pnpm dev --port ${port}`,
    url: baseURL,
    reuseExistingServer: true,
  },
});
