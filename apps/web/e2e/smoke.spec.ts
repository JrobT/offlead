import { expect, test } from '@playwright/test';
import { strings } from '../src/strings';

// The shell's own journeys are in shell.spec.ts; this is the one-line check
// that the app boots on Walk.
test('app boots on the Walk screen', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: strings.home.greeting })).toBeVisible();
});
