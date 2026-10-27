import { expect, test } from '@playwright/test';
import { evidence } from './evidence';

test('scaffold loads', async ({ page }, testInfo) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Offlead' })).toBeVisible();
  await evidence(page, testInfo, 'scaffold');
});
