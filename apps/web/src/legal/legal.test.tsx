import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { GRID_LAT_DEG } from '@offlead/core';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { AppRoutes } from '../app/routes';
import {
  EFFECTIVE_DATE,
  foundersPlaceholders,
  legalDocuments,
  legalIsDraft,
  privacy,
  splitInline,
  splitPlaceholders,
  terms,
} from './content';
import { legalStrings } from './legalStrings';
import { renderLegalArticle } from './renderHtml';

afterEach(cleanup);

const repo = path.resolve(import.meta.dirname, '../../../..');
const workerSource = (file: string) =>
  readFileSync(path.join(repo, 'apps/worker/src', file), 'utf8');

/** The text of one section, lower-cased, for wording checks. */
function sectionText(id: string, doc = privacy): string {
  const section = doc.sections.find((s) => s.id === id);
  if (!section) throw new Error(`no ${doc.slug} section "${id}"`);
  return JSON.stringify(section).toLowerCase();
}

const privacyText = JSON.stringify(privacy).toLowerCase();

describe('legal content', () => {
  it('splits [OWNER: ...] placeholders out of text', () => {
    expect(splitPlaceholders('Write to [OWNER: email] now')).toEqual([
      { text: 'Write to ', placeholder: false },
      { text: '[OWNER: email]', placeholder: true },
      { text: ' now', placeholder: false },
    ]);
  });

  it('leaves nothing to the owner: dated for the last change, and no draft note', () => {
    expect(foundersPlaceholders()).toEqual([]);
    expect(EFFECTIVE_DATE).toBe('1 November 2026');
    expect(legalIsDraft()).toBe(false);
    for (const doc of [privacy, terms]) {
      const html = renderLegalArticle(doc);
      expect(html).toContain('1 November 2026');
      expect(html).not.toContain(legalStrings.reviewNote);
      expect(html).not.toContain('<mark>');
    }
  });

  it('counts a placeholder in the effective date too', () => {
    expect(foundersPlaceholders([privacy], '[OWNER: date]')).toEqual(['[OWNER: date]']);
  });

  it('names Oracle Cloud in London as the routing host, with openrouteservice as the fallback', () => {
    const processors = sectionText('processors');
    expect(processors).toContain('oracle cloud infrastructure');
    expect(processors).toContain('london');
    expect(processors).toContain('in the uk');
    expect(processors).toContain('our own graphhopper routing server');
    expect(processors).toContain('centre of a map square and the rounded walk length');
    expect(processors).toContain('keeps no logs');
    expect(processors).toContain('when our own routing server is down');
    expect(processors).not.toContain('not in use yet');
    expect(sectionText('transfers')).toContain('oracle');
    expect(sectionText('summary')).toContain('hosted by oracle cloud');
    expect(sectionText('ip')).toContain('never see it');
  });

  it('names the owner, and the only email is the PropaApps contact (decision 73)', () => {
    for (const doc of [privacy, terms]) {
      const text = JSON.stringify(doc);
      expect(text).toContain('Jack Trute, trading as PropaApps');
      const emails = text.match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g) ?? [];
      expect(emails.every((e) => e === 'propaapps@gmail.com')).toBe(true);
    }
    expect(JSON.stringify(privacy)).toContain('propaapps@gmail.com');
  });

  it('terms link the public BT.json that is in the brand build, with the ODbL credit', () => {
    const text = JSON.stringify(terms);
    const link = text.match(/\(https:\/\/offlead\.uk(\/pc\/[^/]+\/BT\.json)\)/);
    expect(link).not.toBeNull();
    expect(existsSync(path.join(import.meta.dirname, '../../brand/public', link![1]!))).toBe(true);
    expect(text).toContain('Open Database Licence');
  });

  it('privacy names everyone who receives data, and the rights', () => {
    for (const word of [
      'on your phone',
      'delete all data',
      'cloudflare',
      'openrouteservice',
      'graphhopper',
      'openfreemap',
      'google play',
      'ip address',
      'off-lead answers',
      'erasure',
      'information commissioner',
    ]) {
      expect(privacyText, word).toContain(word);
    }
  });

  // Decision 67: no personal data on the server.
  describe('privacy matches decision 67', () => {
    it('says loops are found from a ~500 m grid square, never the position', () => {
      // GRID_LAT_DEG of latitude in metres; the policy's "about 500 m" must stay true.
      expect(Math.round((GRID_LAT_DEG * 111_320) / 100) * 100).toBe(500);
      const sent = sectionText('sent');
      expect(sent).toContain('map square');
      expect(sent).toContain('about 500 m');
      expect(sent).toContain('never your position');
      expect(sectionText('summary')).toContain('your exact position never leaves the phone');
    });

    it('says the park-scores box, the dog-data reads and the walk length come from the square', () => {
      // useLoops builds them from the square and the distance bucket (decision 67 review).
      const sent = sectionText('sent');
      expect(sent).toContain('in a box built from your map square');
      expect(sent).toContain('worked out from your map square and the loops our server sent');
      expect(sent).toContain('rounded to a fixed step that everyone shares');
      expect(sent).not.toContain('a box around the area shown on the map');
    });

    it('looks postcodes up on the phone (no postcode service) and works out the way home there', () => {
      const sent = sectionText('sent');
      expect(sent).toContain('looked up on your phone and is never sent anywhere');
      expect(sent).toContain('all our website can see is the area');
      expect(sent).toContain('our server never sees the postcode');
      expect(sectionText('summary')).toContain('looked up on your phone and never leaves it');
      // postcodes.io is no longer anyone's processor or recipient.
      expect(privacyText).not.toContain('postcodes.io');
      expect(privacyText).not.toContain('ideal postcodes');
      expect(sectionText('processors')).not.toContain('postcode');
      expect(sent).toContain('worked out on your phone');
      expect(privacyText).not.toMatch(/way home[^"]*routing provider/);
    });

    it('has no install id, no weekly hash and no per-address limits', () => {
      for (const gone of [
        'install code',
        'installhash',
        'every monday',
        'hmac',
        'per-address',
        '/64',
      ]) {
        expect(privacyText, gone).not.toContain(gone);
      }
      expect(sectionText('ip')).toContain('never reads, uses or stores it');
      expect(sectionText('ip')).toContain('cloudflare');
    });

    it('says there is no crash reporting (Sentry removed, decision 67 supersedes 53)', () => {
      expect(privacyText).not.toContain('sentry');
      expect(sectionText('errors')).toContain('does not send crash or error reports');
    });

    it('gives the counters notice: plain daily totals, 13 months, on by default, opt-out', () => {
      const counters = sectionText('counters');
      expect(counters).toContain('13 months');
      expect(counters).toContain('on by default');
      expect(counters).toContain('share anonymous usage counts');
      expect(counters).toContain('no id');
    });

    it('states the audience (decision 63) and the transfer cover (decision 64)', () => {
      expect(sectionText('who')).toContain('in the uk aged 13 and over');
      const transfers = sectionText('transfers');
      expect(transfers).toContain('uk addendum');
      expect(transfers).toContain('data privacy framework');
      expect(transfers).toContain('adequate');
    });
  });

  // What the Worker does, and so what the policy must say. The numbers are read from the
  // Worker, so they cannot drift.
  describe('privacy matches the Worker', () => {
    it('discloses D1 backups for as many days as D1_TIME_TRAVEL_DAYS, plainly', () => {
      const days = /D1_TIME_TRAVEL_DAYS = (\d+)/.exec(workerSource('retention.ts'))?.[1];
      expect(days).toBe('7');
      const backups = sectionText('backups');
      expect(backups).toContain(`last ${days} days`);
      expect(backups).toContain('cannot switch this off');
      expect(backups).toContain('live database');
    });

    it('keeps off-lead answers for the Worker default retention', () => {
      const days = /DEFAULT_RETENTION_DAYS = (\d+)/.exec(workerSource('retention.ts'))?.[1];
      expect(sectionText('sent')).toContain(`after ${days} days`);
    });
  });

  it('terms carry the plain liability wording (decision 65) and the audience', () => {
    const liability = sectionText('liability', terms);
    expect(liability).toContain('foreseeable');
    expect(liability).toContain('death or personal injury');
    expect(liability).toContain('reasonable care and skill');
    expect(liability).toContain('legal rights as a consumer');
    expect(sectionText('service', terms)).toContain('aged 13 and over');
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
    expect(html).not.toContain('<mark>');
    // A placeholder added later is still highlighted.
    const added = renderLegalArticle({ ...privacy, intro: 'Hosted by [OWNER: host].' });
    expect(added).toContain('Hosted by <mark>[OWNER: host]</mark>.');
    expect(html).not.toContain('<script');
    expect(html).toContain('Information Commissioner&#39;s Office');
  });

  it('keeps the contact email out of Cloudflare email obfuscation', () => {
    const html = renderLegalArticle(privacy);
    expect(html.startsWith('<!--email_off-->')).toBe(true);
    expect(html.endsWith('<!--/email_off-->')).toBe(true);
    expect(html).toContain('propaapps@gmail.com');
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
    // Dated for the release, with no "Draft for review" note.
    expect(screen.getByText(/1 November 2026/)).toBeTruthy();
    expect(screen.queryByText(legalStrings.reviewNote)).toBeNull();
    expect(screen.queryByText(/\[OWNER:/)).toBeNull();
  });
});

describe('terms credits', () => {
  it('credits the postcode data as its licences ask (OGL for Code-Point Open, ODbL for OpenStreetMap)', () => {
    const credits = sectionText('credits', terms);
    expect(credits).toContain('os code-point open');
    expect(credits).toContain('open government licence');
    expect(credits).toContain('contains os data © crown copyright and database right 2026');
    expect(credits).toContain(
      'contains royal mail data © royal mail copyright and database right 2026',
    );
    expect(credits).toContain(
      'contains national statistics data © crown copyright and database right 2026',
    );
    expect(credits).toContain('© openstreetmap contributors, under the open database licence');
  });

  it('credits the open access land data as the audit gives it, linking the licence (T41)', () => {
    const items = terms.sections
      .find((s) => s.id === 'credits')!
      .blocks.flatMap((b) => (b.kind === 'ul' ? b.items : []));
    const line = items.find((i) => i.startsWith('Open access land boundaries'))!;
    expect(line).toBe(
      'Open access land boundaries come from the CRoW Act 2000 Access Layer, © Natural England copyright, under the [Open Government Licence v3.0](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/). Contains OS data © Crown copyright and database right 2026.',
    );
    // Beside the postcode line, which comes first.
    expect(items.findIndex((i) => i.startsWith('Postcode positions in Great Britain'))).toBe(
      items.indexOf(line) - 1,
    );
  });

  it('shows a [label](https://...) as a link in both renderers, and only https', () => {
    expect(
      splitInline(
        'under the [OGL v3.0](https://example.test/ogl). Next [OWNER: x] [no](http://a.test)',
      ),
    ).toEqual([
      { text: 'under the ', placeholder: false },
      { text: 'OGL v3.0', placeholder: false, href: 'https://example.test/ogl' },
      { text: '. Next ', placeholder: false },
      { text: '[OWNER: x]', placeholder: true },
      { text: ' [no](http://a.test)', placeholder: false },
    ]);
    const html = renderLegalArticle(terms);
    expect(html).toContain(
      '<a href="https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/" rel="noopener noreferrer">Open Government Licence v3.0</a>',
    );
    expect(html).not.toContain('](https://');
  });
});
