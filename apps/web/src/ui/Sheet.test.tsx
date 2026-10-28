import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FULL_SHARE,
  MIN_BODY,
  nearestSnap,
  Sheet,
  sheetHeights,
  stepSnap,
  type SheetSnap,
} from './Sheet';

class FakeResizeObserver {
  observe = vi.fn();
  disconnect = vi.fn();
  unobserve = vi.fn();
}

function setWide(wide: boolean) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      matches: wide && query.includes('768'),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  );
  window.matchMedia = globalThis.matchMedia;
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
  setWide(false);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function sheet(snap: SheetSnap, onSnapChange = vi.fn()) {
  render(
    <div>
      <Sheet
        label="Loop options"
        handleLabel="Resize"
        snap={snap}
        onSnapChange={onSnapChange}
        header={<h1>Three loops ready.</h1>}
        footer={<button type="button">Start walk</button>}
        expanded={<p>More about this loop</p>}
        aboveEdge={<p>Credits</p>}
      >
        <p>The cards</p>
      </Sheet>
    </div>,
  );
  return onSnapChange;
}

describe('sheetHeights', () => {
  const container = 800;

  it('fits the content at half, between peek and the cap', () => {
    const h = sheetHeights({ container, chrome: 150, content: 240 });
    expect(h.peek).toBe(150);
    expect(h.half).toBe(390);
    expect(h.full).toBe(container * FULL_SHARE);
  });

  it('never cuts the content at half when it fits the screen (130% text: a card taller than 62%)', () => {
    // 740 px screen, 130% text: handle, header and footer 200 px, a card and its dots 440 px.
    const h = sheetHeights({ container: 740, chrome: 200, content: 440 });
    expect(h.half).toBe(640);
    expect(h.half).toBeGreaterThan(740 * 0.62);
    expect(h.full).toBe(h.half > 740 * FULL_SHARE ? h.half : 740 * FULL_SHARE);
  });

  it('caps half at the full share of the screen, so a body taller than that scrolls', () => {
    const h = sheetHeights({ container, chrome: 150, content: 2000 });
    expect(h.half).toBe(container * FULL_SHARE);
    expect(h.full).toBe(h.half);
  });

  it('keeps a minimum body at half, even for a short one', () => {
    const h = sheetHeights({ container, chrome: 150, content: 10 });
    expect(h.half).toBe(150 + MIN_BODY);
  });

  it('is always ordered and never taller than the screen', () => {
    for (const container of [0, 200, 480, 740, 1200]) {
      for (const chrome of [0, 90, 150, 400]) {
        for (const content of [0, 100, 600]) {
          const h = sheetHeights({ container, chrome, content });
          expect(h.peek).toBeLessThanOrEqual(h.half);
          expect(h.half).toBeLessThanOrEqual(h.full);
          expect(h.full).toBeLessThanOrEqual(container);
        }
      }
    }
  });
});

describe('snapping', () => {
  const heights = { peek: 150, half: 390, full: 700 };

  it('picks the nearest snap to where the sheet is thrown', () => {
    expect(nearestSnap(heights, 160)).toBe('peek');
    expect(nearestSnap(heights, 300)).toBe('half');
    expect(nearestSnap(heights, 560)).toBe('full');
    expect(nearestSnap(heights, 9999)).toBe('full');
    expect(nearestSnap(heights, -50)).toBe('peek');
  });

  it('steps one snap at a time and stops at the ends', () => {
    expect(stepSnap('peek', 1)).toBe('half');
    expect(stepSnap('half', 1)).toBe('full');
    expect(stepSnap('full', 1)).toBe('full');
    expect(stepSnap('half', -1)).toBe('peek');
    expect(stepSnap('peek', -1)).toBe('peek');
  });
});

describe('Sheet', () => {
  it('is a named region with a grab-handle button, header, body and footer', () => {
    sheet('half');
    const region = screen.getByRole('region', { name: 'Loop options' });
    expect(region.getAttribute('data-sheet-mode')).toBe('sheet');
    expect(region.getAttribute('data-snap')).toBe('half');
    expect(screen.getByRole('button', { name: 'Resize' }).getAttribute('aria-expanded')).toBe(
      'true',
    );
    expect(screen.getByRole('heading', { name: 'Three loops ready.' })).toBeTruthy();
    expect(screen.getByText('The cards')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Start walk' })).toBeTruthy();
  });

  it('puts the above-edge content outside the clipped sheet, visible at every snap', () => {
    for (const snap of ['peek', 'half', 'full'] as const) {
      sheet(snap);
      const credits = screen.getByText('Credits');
      expect(credits.closest('[inert]')).toBeNull();
      expect(credits.closest('.overflow-hidden')).toBeNull();
      cleanup();
    }
    setWide(true);
    sheet('half');
    expect(screen.queryByText('Credits')).toBeNull();
  });

  it('lets the map underneath be dragged through the above-edge strip; only what is in it can opt in', () => {
    sheet('half');
    const strip = screen.getByText('Credits').parentElement;
    expect(strip?.className).toContain('pointer-events-none');
  });

  it('shows the extra body only when full', () => {
    sheet('half');
    expect(screen.queryByText('More about this loop')).toBeNull();
    cleanup();
    sheet('full');
    expect(screen.getByText('More about this loop')).toBeTruthy();
  });

  it('peek hides the body from the keyboard and screen readers but keeps header and footer', () => {
    sheet('peek');
    const body = screen.getByText('The cards').closest('[inert]');
    expect(body).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Resize' }).getAttribute('aria-expanded')).toBe(
      'false',
    );
    expect(screen.getByRole('button', { name: 'Start walk' }).closest('[inert]')).toBeNull();
    expect(
      screen.getByRole('heading', { name: 'Three loops ready.' }).closest('[inert]'),
    ).toBeNull();
  });

  it('the handle resizes from the keyboard: arrows step, a click toggles half and full', () => {
    const onSnapChange = sheet('half');
    const handle = screen.getByRole('button', { name: 'Resize' });
    fireEvent.keyDown(handle, { key: 'ArrowUp' });
    expect(onSnapChange).toHaveBeenLastCalledWith('full');
    fireEvent.keyDown(handle, { key: 'ArrowDown' });
    expect(onSnapChange).toHaveBeenLastCalledWith('peek');
    fireEvent.keyDown(handle, { key: 'Enter' });
    expect(onSnapChange).toHaveBeenCalledTimes(2);
    fireEvent.click(handle);
    expect(onSnapChange).toHaveBeenLastCalledWith('full');
  });

  it('a click from peek opens to half', () => {
    const onSnapChange = sheet('peek');
    fireEvent.click(screen.getByRole('button', { name: 'Resize' }));
    expect(onSnapChange).toHaveBeenLastCalledWith('half');
  });

  it('from 768px it is a docked panel: no handle, no snaps, everything in view', () => {
    setWide(true);
    const onSnapChange = sheet('peek');
    const region = screen.getByRole('region', { name: 'Loop options' });
    expect(region.getAttribute('data-sheet-mode')).toBe('panel');
    expect(screen.queryByRole('button', { name: 'Resize' })).toBeNull();
    expect(screen.getByText('The cards').closest('[inert]')).toBeNull();
    expect(screen.getByText('More about this loop')).toBeTruthy();
    expect(onSnapChange).not.toHaveBeenCalled();
  });
});
