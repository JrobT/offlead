// Free tier: loop options remembered from before are never sent (a refund, or old local data).
import { cleanup, render } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LOOPS_PATH, type LoopQuery } from '../loops/contract';
import { LONDON_QUERY } from '../loops/fixtures';
import { LOOP_MODES_KEY } from '../loops/loopModes';

vi.mock(
  '../../lib/entitlement/useEntitlement',
  async () => (await import('./freeTierMock')).freeEntitlementModule,
);
const seen = vi.hoisted(() => [] as (LoopQuery | null)[]);
vi.mock('../loops/useLoops', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../loops/useLoops')>()),
  useLoops: (query: LoopQuery | null) => {
    seen.push(query);
    return { state: { status: 'loading' }, shuffle: () => {}, shuffling: false, retry: () => {} };
  },
}));
vi.mock('../../lib/map', () => ({
  lineBounds: () => null,
  WalkMap: () => <div data-testid="walk-map" />,
}));

const { LoopOptions } = await import('../loops/LoopOptions');

class Observer {
  observe() {}
  disconnect() {}
  unobserve() {}
}
beforeEach(() => {
  vi.stubGlobal('ResizeObserver', Observer);
  vi.stubGlobal('IntersectionObserver', Observer);
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  vi.unstubAllGlobals();
  cleanup();
  seen.length = 0;
  localStorage.clear();
});

describe('free tier: remembered loop options', () => {
  it('asks for loops with no options, though some are stored', () => {
    localStorage.setItem(LOOP_MODES_KEY, JSON.stringify(['lit', 'paved']));
    render(
      <MemoryRouter initialEntries={[{ pathname: LOOPS_PATH, state: LONDON_QUERY }]}>
        <Routes>
          <Route path={LOOPS_PATH} element={<LoopOptions />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(seen.length).toBeGreaterThan(0);
    for (const query of seen) expect(query?.modes).toEqual([]);
  });
});
