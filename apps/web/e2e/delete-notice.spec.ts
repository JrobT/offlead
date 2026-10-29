import { expect, test } from '@playwright/test';
import { settingsStrings as t } from '../src/features/settings/settingsStrings';

// Release test, 29 Oct: "All your data is deleted." never showed after Settings → Delete all
// data → Delete everything, on the A15's app and in Chrome on it. The reloaded Settings
// screen's first render read the flag and removed it; the settings store then published in
// the middle of that render, React threw the render away and mounted the screen again, and
// the second read found nothing. A laptop usually finishes the render before the store
// publishes, so the CPU is slowed to a phone's. One round only, to keep CI quick: the
// deterministic check is src/features/settings/useDeleteDone.test.tsx.

const ROUNDS = 1;

test('says "All your data is deleted." after the reload on a slow phone', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/settings');
  await expect(page.getByRole('radio', { name: t.units.mi })).toBeEnabled();
  const cdp = await page.context().newCDPSession(page);

  for (let round = 1; round <= ROUNDS; round++) {
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    await page.getByRole('button', { name: t.deleteAll.button }).click();
    await Promise.all([
      page.waitForEvent('load'),
      page.getByRole('button', { name: t.deleteAll.confirm }).click(),
    ]);
    // Settings has loaded (its radios enable once the store has published) and says it.
    await expect(page.getByRole('radio', { name: t.units.mi })).toBeEnabled({ timeout: 15_000 });
    await expect(page.getByText(t.deleteAll.done), `round ${round}`).toBeVisible();
  }

  // Said once: the next visit to Settings doesn't repeat it.
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  await page.reload();
  await expect(page.getByRole('radio', { name: t.units.mi })).toBeEnabled();
  await expect(page.getByText(t.deleteAll.done)).toHaveCount(0);
});
