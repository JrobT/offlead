import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { db } from '../../lib/db/schema';
import { fixtureFinished, fixtureLoop } from '../summary/fixtures';
import { LastWalk } from './LastWalk';

beforeEach(async () => {
  await Promise.all([db.walks.clear(), db.favourites.clear(), db.loops.clear()]);
  await db.loops.put(fixtureLoop);
});
afterEach(cleanup);

const renderRow = () =>
  render(
    <MemoryRouter>
      <LastWalk />
    </MemoryRouter>,
  );

describe('LastWalk (Walk home)', () => {
  it('shows nothing before the first walk', async () => {
    renderRow();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByTestId('last-walk')).toBeNull();
  });

  it('links to the newest finished walk, with its loop name', async () => {
    await db.walks.put(fixtureFinished('older', { startT: 1_000_000 }));
    await db.walks.put(fixtureFinished('newer', { startT: 2_000_000 }));
    renderRow();
    const row = await screen.findByTestId('last-walk');
    expect(row.getAttribute('href')).toBe('/walks/newer');
    expect(row.textContent).toContain('Your last walk');
    expect(row.textContent).toContain(fixtureLoop.autoName!);
  });
});
