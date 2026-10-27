import type { Page, TestInfo } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

/**
 * Saves a named screenshot into docs/evidence/<EVIDENCE_TASK>/ when the env
 * var is set (evidence runs); otherwise it only attaches to the report.
 */
export async function evidence(page: Page, testInfo: TestInfo, name: string) {
  const file = `${name}--${testInfo.project.name}.png`;
  const task = process.env.EVIDENCE_TASK;
  if (task) {
    const dir = path.resolve(import.meta.dirname, '../../../docs/evidence', task);
    await mkdir(dir, { recursive: true });
    await page.screenshot({ path: path.join(dir, file), fullPage: true });
  }
  await testInfo.attach(file, {
    body: await page.screenshot({ fullPage: true }),
    contentType: 'image/png',
  });
}
