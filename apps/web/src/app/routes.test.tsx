import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { strings } from '../strings';
import { AppRoutes } from './routes';

function at(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AppRoutes />
    </MemoryRouter>,
  );
}

afterEach(cleanup);

describe('routes', () => {
  it.each([
    ['/', strings.home.greeting],
    ['/walks', strings.walks.title],
    ['/stats', strings.stats.title],
    ['/settings', strings.settings.title],
  ])('%s shows its heading', async (path, heading) => {
    at(path);
    // Every screen but Walk is a lazy chunk (the shell budget, SPEC §13), so it arrives a tick later.
    expect(await screen.findByRole('heading', { level: 1, name: heading })).toBeTruthy();
  });

  it('marks exactly the current tab', () => {
    at('/stats');
    const nav = screen.getByRole('navigation', { name: strings.nav.label });
    const links = within(nav).getAllByRole('link');
    expect(links.map((l) => l.textContent)).toEqual(['Walk', 'Walks', 'Stats']);
    expect(links.map((l) => l.getAttribute('aria-current'))).toEqual([null, null, 'page']);
  });

  it('Walk is only active on the home route', () => {
    at('/walks');
    const nav = screen.getByRole('navigation', { name: strings.nav.label });
    expect(within(nav).getByRole('link', { name: 'Walk' }).getAttribute('aria-current')).toBeNull();
    expect(within(nav).getByRole('link', { name: 'Walks' }).getAttribute('aria-current')).toBe(
      'page',
    );
  });

  it('moves between tabs and to Settings', async () => {
    at('/');
    fireEvent.click(screen.getByRole('link', { name: 'Stats' }));
    expect(
      await screen.findByRole('heading', { level: 1, name: strings.stats.title }),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('link', { name: 'Walk' }));
    fireEvent.click(screen.getByRole('link', { name: strings.nav.settings }));
    expect(
      await screen.findByRole('heading', { level: 1, name: strings.settings.title }),
    ).toBeTruthy();
    expect(screen.queryByRole('navigation', { name: strings.nav.label })).toBeNull();
  });

  it('empty states say what will appear, with Teemo lying down', async () => {
    at('/walks');
    // The Walks tab reads Dexie first, so the empty state arrives a tick later.
    expect(await screen.findByText(strings.walks.emptyTitle)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Find a walk' })).toBeTruthy();
    const teemo = screen.getByTestId('teemo');
    expect(teemo.getAttribute('data-pose')).toBe('rest');
    expect(teemo.getAttribute('aria-hidden')).toBe('true');
  });

  it('unknown URLs show the not-found screen', () => {
    at('/nowhere');
    expect(screen.getByText(strings.notFound.title)).toBeTruthy();
  });
});

describe('strings', () => {
  const flat = (value: unknown): string[] =>
    typeof value === 'string'
      ? [value]
      : typeof value === 'object' && value !== null
        ? Object.values(value).flatMap(flat)
        : [];

  it('follow the voice rules: no "Oops", at most one exclamation mark each', () => {
    for (const s of flat(strings)) {
      expect(s).not.toMatch(/\boops\b/i);
      expect((s.match(/!/g) ?? []).length).toBeLessThanOrEqual(1);
    }
  });

  it('builds the walk-done line from DESIGN.md §9', () => {
    expect(strings.summary.done(41, '2.9')).toBe(
      'Walk done. 41 minutes, 2.9 km, and one very happy dog.',
    );
    expect(strings.summary.done(1, '0.1')).toContain('1 minute,');
  });
});
