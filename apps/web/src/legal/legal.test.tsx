import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { AppRoutes } from '../app/routes';
import { foundersPlaceholders, legalDocuments, privacy, splitPlaceholders, terms } from './content';
import { renderLegalArticle } from './renderHtml';

afterEach(cleanup);

describe('legal content', () => {
  it('splits [FOUNDER: ...] placeholders out of text', () => {
    expect(splitPlaceholders('Write to [FOUNDER: email] now')).toEqual([
      { text: 'Write to ', placeholder: false },
      { text: '[FOUNDER: email]', placeholder: true },
      { text: ' now', placeholder: false },
    ]);
  });

  it('marks the founder facts: contact, name, address and date', () => {
    const found = foundersPlaceholders().join('\n');
    for (const word of ['contact email', 'legal name', 'postal address', 'effective date']) {
      expect(found).toContain(word);
    }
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
    expect(html).toContain('<mark>[FOUNDER: effective date]</mark>');
    expect(html).not.toContain('<script');
    expect(html).toContain('Information Commissioner&#39;s Office');
  });
});

describe('app routes', () => {
  it.each([
    ['/privacy', legalDocuments.privacy.title],
    ['/terms', legalDocuments.terms.title],
  ])('%s shows its page, not NotFound', (path, title) => {
    render(
      <MemoryRouter initialEntries={[path]}>
        <AppRoutes />
      </MemoryRouter>,
    );
    expect(screen.getByRole('heading', { level: 1, name: title })).toBeTruthy();
    expect(screen.getAllByText(/\[FOUNDER:/).length).toBeGreaterThan(0);
  });
});
