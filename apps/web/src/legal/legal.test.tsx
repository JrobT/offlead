import { readFileSync } from 'node:fs';
import path from 'node:path';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { AppRoutes } from '../app/routes';
import { foundersPlaceholders, legalDocuments, privacy, splitPlaceholders, terms } from './content';
import { renderLegalArticle } from './renderHtml';

afterEach(cleanup);

const repo = path.resolve(import.meta.dirname, '../../../..');
const workerSource = (file: string) =>
  readFileSync(path.join(repo, 'apps/worker/src', file), 'utf8');

/** The text of one privacy section, lower-cased, for wording checks. */
function sectionText(id: string): string {
  const section = privacy.sections.find((s) => s.id === id);
  if (!section) throw new Error(`no privacy section "${id}"`);
  return JSON.stringify(section).toLowerCase();
}

describe('legal content', () => {
  it('splits [OWNER: ...] placeholders out of text', () => {
    expect(splitPlaceholders('Write to [OWNER: email] now')).toEqual([
      { text: 'Write to ', placeholder: false },
      { text: '[OWNER: email]', placeholder: true },
      { text: ' now', placeholder: false },
    ]);
  });

  it('names the owner and marks the facts still to fill: contact and date', () => {
    const found = foundersPlaceholders().join('\n');
    for (const word of ['contact email', 'effective date']) expect(found).toContain(word);
    expect(JSON.stringify(privacy)).toContain('Jack Trute, trading as ProperApps');
  });

  it('privacy covers what SPEC section 13 and T30 require', () => {
    const text = JSON.stringify(privacy).toLowerCase();
    for (const word of [
      'on your device',
      'delete all data',
      'sentry',
      'coordinates',
      'cloudflare',
      'openrouteservice',
      'graphhopper',
      'openfreemap',
      'postcodes.io',
      'google play',
      'ip address',
      'off-lead reports',
      'every monday',
      'erasure',
      'information commissioner',
    ]) {
      expect(text, word).toContain(word);
    }
  });

  // What the Worker does, and so what the policy must say (review S3 and the Worker fixes;
  // docs/audits/privacy.md). The numbers are read from the Worker, so they cannot drift.
  describe('privacy matches the Worker', () => {
    it('discloses D1 backups for as many days as D1_TIME_TRAVEL_DAYS, plainly', () => {
      const days = /D1_TIME_TRAVEL_DAYS = (\d+)/.exec(workerSource('retention.ts'))?.[1];
      expect(days).toBe('7');
      const backups = sectionText('backups');
      expect(backups).toContain('backups');
      expect(backups).toContain(`last ${days} days`);
      expect(backups).toContain('cannot switch this off');
      expect(backups).toContain('live database');
      // Every "deleted" claim that backups change says so, in the sections that make it.
      for (const id of ['summary', 'counters', 'ip', 'rights']) {
        expect(sectionText(id), id).toMatch(/backup/);
        expect(sectionText(id), id).toContain(`${days} `);
      }
    });

    it('keeps reports for the Worker default retention, and the guards for their day only', () => {
      const days = /DEFAULT_RETENTION_DAYS = (\d+)/.exec(workerSource('retention.ts'))?.[1];
      const counters = sectionText('counters');
      expect(counters).toContain(`after ${days} days`);
      expect(counters).toContain('that day only');
      expect(counters).toContain('nightly clean-up');
    });

    it('describes the per-address and per-install counters and how long they last', () => {
      const ip = sectionText('ip');
      expect(ip).toContain('per-address counters');
      expect(ip).toContain('per-install counters');
      expect(ip).toContain('two days at most');
      expect(ip).toContain('/64');
      expect(ip).not.toContain('expire within a day or an hour');
      // The request number is stored, as a scrambled code, for 10 minutes (REQUEST_ID_TTL_SECONDS).
      const ttl = /REQUEST_ID_TTL_SECONDS = (\d+)/.exec(workerSource('limits/requestId.ts'))?.[1];
      expect(ttl).toBe('600');
      expect(sectionText('sent')).toContain('stops working after 10 minutes');
    });

    it('says native crash reporting is off, as sentry.ts has it', () => {
      expect(
        readFileSync(path.join(repo, 'apps/web/src/lib/telemetry/sentry.ts'), 'utf8'),
      ).toContain('enableNative: false');
      const errors = sectionText('errors');
      expect(errors).toContain('native crash reporting');
      expect(errors).toContain('switched off');
      expect(errors).toContain('not sent to sentry');
    });

    it('no longer promises a 13-month retention that no code enforces', () => {
      const text = JSON.stringify(privacy);
      expect(text).not.toContain('kept for 13 months');
      expect(foundersPlaceholders().join('\n')).toContain('13 months');
    });
  });

  it('has unique section ids', () => {
    for (const doc of [privacy, terms]) {
      const ids = doc.sections.map((s) => s.id);
      expect(new Set(ids).size).toBe(ids.length);
    }
  });
});

describe('static article', () => {
  it('renders every section, escapes text and highlights placeholders', () => {
    const html = renderLegalArticle(privacy);
    for (const s of privacy.sections) expect(html).toContain(`id="${s.id}-h"`);
    expect(html).toContain('<mark>[OWNER: effective date, set on first public release]</mark>');
    expect(html).not.toContain('<script');
    expect(html).toContain('Information Commissioner&#39;s Office');
  });
});

describe('app routes', () => {
  it.each([
    ['/privacy', legalDocuments.privacy.title],
    ['/terms', legalDocuments.terms.title],
  ])('%s shows its page, not NotFound', async (path, title) => {
    render(
      <MemoryRouter initialEntries={[path]}>
        <AppRoutes />
      </MemoryRouter>,
    );
    // The legal pages are lazy chunks (the shell budget, SPEC §13).
    expect(await screen.findByRole('heading', { level: 1, name: title })).toBeTruthy();
    expect(screen.getAllByText(/\[OWNER:/).length).toBeGreaterThan(0);
  });
});
