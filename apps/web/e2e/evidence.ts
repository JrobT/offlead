import type { Page, TestInfo } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

/**
 * Saves a named screenshot into docs/evidence/<EVIDENCE_TASK>/ and attaches it to the report,
 * when the env var is set (evidence runs); otherwise it does nothing.
 */
export async function evidence(
  page: Page,
  testInfo: TestInfo,
  name: string,
  { fullPage = true }: { fullPage?: boolean } = {},
) {
  const task = process.env.EVIDENCE_TASK;
  // Pictures only in an evidence run: they are kept in docs/evidence/, and a full-page capture on
  // every run costs seconds on CI.
  if (!task) return;
  // Not mid screen transition (M1): <html data-nav> is there while one runs.
  await page.waitForFunction(() => !document.documentElement.hasAttribute('data-nav'));
  const file = `${name}--${testInfo.project.name}.png`;
  const dir = path.resolve(import.meta.dirname, '../../../docs/evidence', task);
  await mkdir(dir, { recursive: true });
  const body = await page.screenshot({ fullPage });
  await writeFile(path.join(dir, file), body);
  await testInfo.attach(file, { body, contentType: 'image/png' });
}
