import { readFileSync } from 'node:fs';
import path from 'node:path';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { siteFiles } from '../../vite.site';
import { legalDocuments } from '../legal/content';
import { renderMadeBy } from '../legal/renderHtml';
import { LegalPage } from '../legal/LegalPage';
import { MadeBy, PropaAppsMark } from './PropaAppsMark';
import { MADE_BY, PROPAAPPS_MARK, PROPAAPPS_SIZES, propaAppsMarkSvg } from './propaAppsMarkArt';

afterEach(cleanup);

const webRoot = path.resolve(import.meta.dirname, '../..');

describe('PropaAppsMark', () => {
  it('is an image named PropaApps, drawn from the one art file', () => {
    render(<PropaAppsMark />);
    const svg = screen.getByRole('img', { name: 'PropaApps' });
    expect(svg.getAttribute('viewBox')).toBe(
      `0 0 ${PROPAAPPS_MARK.width} ${PROPAAPPS_MARK.height}`,
    );
    const [tile, word] = Array.from(svg.querySelectorAll('path'));
    expect(tile?.getAttribute('d')).toBe(PROPAAPPS_MARK.tile);
    expect(tile?.getAttribute('fill-rule')).toBe('evenodd');
    expect(word?.getAttribute('d')).toBe(PROPAAPPS_MARK.word);
    // One colour, set by the place that uses it.
    expect(svg.getAttribute('fill')).toBe('currentColor');
  });

  it('is hidden from assistive tech, and unnamed, when it sits beside the words', () => {
    const { container } = render(<PropaAppsMark decorative />);
    const svg = container.querySelector('svg')!;
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect(svg.getAttribute('role')).toBeNull();
    expect(svg.getAttribute('aria-label')).toBeNull();
    expect(screen.queryByRole('img')).toBeNull();
  });

  it('draws at 16, 20, 24 and 48 px high, in rem so it follows the text size', () => {
    expect(PROPAAPPS_SIZES).toEqual({ sm: 16, md: 20, lg: 24, xl: 48 });
    for (const [size, rem] of [
      ['sm', '1rem'],
      ['md', '1.25rem'],
      ['lg', '1.5rem'],
      ['xl', '3rem'],
    ] as const) {
      const { container, unmount } = render(<PropaAppsMark size={size} />);
      const svg = container.querySelector('svg')!;
      expect(svg.getAttribute('class')).toContain(`h-[${rem}]`);
      expect(svg.getAttribute('height')).toBe(String(PROPAAPPS_SIZES[size]));
      unmount();
    }
  });

  it('carries no colour of its own (DESIGN.md: tokens only)', () => {
    const art = readFileSync(path.join(webRoot, 'src/ui/propaAppsMarkArt.ts'), 'utf8');
    expect(art).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(art).not.toMatch(/rgb|hsl/i);
    expect(propaAppsMarkSvg()).not.toMatch(/#[0-9a-f]{3,8}\b/i);
  });
});

describe('MadeBy', () => {
  it('says "Offlead is made by" once, and the mark names PropaApps', () => {
    const { container } = render(<MadeBy />);
    expect(container.textContent).toBe(MADE_BY);
    expect(screen.getAllByRole('img')).toHaveLength(1);
    expect(screen.getByRole('img', { name: 'PropaApps' })).toBeTruthy();
    // Quiet: the muted text colour, and not a link to anywhere.
    expect(container.querySelector('p')!.className).toContain('text-text-muted');
    expect(container.querySelector('a')).toBeNull();
  });
});

describe('placements', () => {
  // Settings is covered in features/settings/settings.test.tsx.
  it.each(['privacy', 'terms'] as const)('the in-app %s page ends with it', (slug) => {
    const { container } = render(
      <MemoryRouter>
        <LegalPage doc={legalDocuments[slug]} />
      </MemoryRouter>,
    );
    const footer = container.querySelector('footer')!;
    expect(footer.textContent).toBe(MADE_BY);
    expect(screen.getAllByRole('img', { name: 'PropaApps' })).toHaveLength(1);
  });
});

describe('static pages', () => {
  it('the inline SVG is the same mark: same viewBox, shapes and name, no script, no request', () => {
    const { container } = render(<PropaAppsMark />);
    const live = container.querySelector('svg')!;
    const doc = new DOMParser().parseFromString(propaAppsMarkSvg(), 'text/html');
    const staticSvg = doc.querySelector('svg')!;
    for (const attr of ['viewBox', 'width', 'height', 'fill', 'role', 'aria-label']) {
      expect(staticSvg.getAttribute(attr), attr).toBe(live.getAttribute(attr));
    }
    expect(Array.from(staticSvg.querySelectorAll('path')).map((p) => p.getAttribute('d'))).toEqual(
      Array.from(live.querySelectorAll('path')).map((p) => p.getAttribute('d')),
    );
    const html = renderMadeBy();
    expect(html).not.toMatch(/<script|<style|<image|<use|<a |href=|url\(|style=|xlink/i);
    expect(html).toContain(`<span>${MADE_BY}</span>`);
  });

  it.each([
    ['landing', '/landing/'],
    ['privacy', '/privacy/'],
    ['terms', '/terms/'],
  ])('the %s page gets the made-by line in its footer when built', (page, url) => {
    const transform = siteFiles().transformIndexHtml as {
      handler: (html: string, ctx: { path: string }) => string;
    };
    const source = readFileSync(path.join(webRoot, page, 'index.html'), 'utf8');
    const html = transform.handler(source, { path: url });
    expect(html).not.toContain('<!--MADE_BY-->');
    const footer = /<footer[\s\S]*<\/footer>/.exec(html)![0];
    expect(footer).toContain(renderMadeBy());
    expect(footer.match(/aria-label="PropaApps"/g)).toHaveLength(1);
  });
});
