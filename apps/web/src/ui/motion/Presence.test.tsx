import { act, cleanup, render, renderHook, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Presence } from './Presence';
import { usePresentItems } from './usePresentItems';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/**
 * jsdom has no CSS transitions. This stands in for one: every Presence box reports one running
 * transition until `finish()` resolves it.
 */
function fakeTransitions() {
  let resolve: () => void = () => {};
  let running = true;
  const finished = new Promise<void>((r) => {
    resolve = r;
  });
  const getAnimations = vi.fn(function (this: Element) {
    if (!running) return [];
    return [{ effect: { target: this }, finished } as unknown as Animation];
  });
  Object.defineProperty(HTMLElement.prototype, 'getAnimations', {
    configurable: true,
    value: getAnimations,
  });
  return {
    async finish() {
      running = false;
      resolve();
      await act(async () => {
        await finished;
      });
    },
    restore() {
      delete (HTMLElement.prototype as { getAnimations?: unknown }).getAnimations;
    },
  };
}

describe('Presence', () => {
  it('settles at once where nothing animates (jsdom, browsers without @starting-style)', () => {
    render(
      <Presence show data-testid="p">
        Screen stays on
      </Presence>,
    );
    const p = screen.getByTestId('p');
    expect(p.getAttribute('data-motion')).toBe('settled');
    expect(p.className).toContain('ol-presence');
    expect(p.firstElementChild?.className).toBe('ol-presence-inner');
  });

  it('enters, then settles when its transitions end', async () => {
    const fake = fakeTransitions();
    try {
      render(
        <Presence show data-testid="p">
          Screen stays on
        </Presence>,
      );
      expect(screen.getByTestId('p').getAttribute('data-motion')).toBe('entering');
      await fake.finish();
      expect(screen.getByTestId('p').getAttribute('data-motion')).toBe('settled');
    } finally {
      fake.restore();
    }
  });

  it('is inert while it leaves, then unmounts and calls onExited', async () => {
    const onExited = vi.fn();
    const { rerender } = render(
      <Presence show data-testid="p" onExited={onExited}>
        <button type="button">Dismiss</button>
      </Presence>,
    );
    const fake = fakeTransitions();
    try {
      rerender(
        <Presence show={false} data-testid="p" onExited={onExited}>
          <button type="button">Dismiss</button>
        </Presence>,
      );
      const p = screen.getByTestId('p');
      expect(p.getAttribute('data-motion')).toBe('exiting');
      expect(p.hasAttribute('inert')).toBe(true);
      expect(onExited).not.toHaveBeenCalled();
      await fake.finish();
      expect(screen.queryByTestId('p')).toBeNull();
      expect(onExited).toHaveBeenCalledTimes(1);
    } finally {
      fake.restore();
    }
  });

  it('comes back if shown again while it leaves', () => {
    const fake = fakeTransitions();
    try {
      const { rerender } = render(<Presence show={false}>x</Presence>);
      expect(screen.queryByText('x')).toBeNull();
      rerender(
        <Presence show data-testid="p">
          x
        </Presence>,
      );
      rerender(
        <Presence show={false} data-testid="p">
          x
        </Presence>,
      );
      expect(screen.getByTestId('p').getAttribute('data-motion')).toBe('exiting');
      rerender(
        <Presence show data-testid="p">
          x
        </Presence>,
      );
      const p = screen.getByTestId('p');
      expect(p.getAttribute('data-motion')).toBe('entering');
      expect(p.hasAttribute('inert')).toBe(false);
    } finally {
      fake.restore();
    }
  });

  it('staggers by index (40 ms, capped), grows and keeps its space on request', () => {
    const fake = fakeTransitions();
    try {
      render(
        <>
          <Presence show index={2} data-testid="a">
            a
          </Presence>
          <Presence show index={9} stagger={3} grow data-testid="b">
            b
          </Presence>
          <Presence show collapse={false} data-testid="c">
            c
          </Presence>
        </>,
      );
      expect(screen.getByTestId('a').style.getPropertyValue('--ol-delay')).toBe('80ms');
      const b = screen.getByTestId('b');
      expect(b.style.getPropertyValue('--ol-delay')).toBe('80ms');
      expect(b.hasAttribute('data-grow')).toBe(true);
      const c = screen.getByTestId('c');
      expect(c.style.getPropertyValue('--ol-delay')).toBe('');
      expect(c.getAttribute('data-collapse')).toBe('false');
    } finally {
      fake.restore();
    }
  });

  it('shows at rest with appear={false}, and renders the element asked for', () => {
    const fake = fakeTransitions();
    try {
      render(
        <ul>
          <Presence show appear={false} as="li" data-testid="p">
            row
          </Presence>
        </ul>,
      );
      const p = screen.getByTestId('p');
      expect(p.tagName).toBe('LI');
      expect(p.getAttribute('data-motion')).toBe('settled');
    } finally {
      fake.restore();
    }
  });
});

describe('usePresentItems', () => {
  const key = (s: string) => s;

  it('keeps a removed item in its place until its exit has played', () => {
    const { result, rerender } = renderHook(({ items }) => usePresentItems(items, key), {
      initialProps: { items: ['a', 'b', 'c'] },
    });
    rerender({ items: ['a', 'c'] });
    expect(result.current.map((r) => [r.key, r.show])).toEqual([
      ['a', true],
      ['b', false],
      ['c', true],
    ]);
    act(() => result.current[1]?.onExited());
    expect(result.current.map((r) => r.key)).toEqual(['a', 'c']);
  });

  it('marks only items added after the first batch as new, even a batch that loads late', () => {
    const { result, rerender } = renderHook(({ items }) => usePresentItems(items, key), {
      initialProps: { items: [] as string[] },
    });
    rerender({ items: ['a', 'b'] });
    expect(result.current.map((r) => r.isNew)).toEqual([false, false]);
    rerender({ items: ['a', 'x', 'b'] });
    expect(result.current.map((r) => [r.key, r.isNew])).toEqual([
      ['a', false],
      ['x', true],
      ['b', false],
    ]);
  });

  it('puts a removed first item back at the top, and takes back one added again', () => {
    const { result, rerender } = renderHook(({ items }) => usePresentItems(items, key), {
      initialProps: { items: ['a', 'b'] },
    });
    rerender({ items: ['b'] });
    expect(result.current.map((r) => [r.key, r.show])).toEqual([
      ['a', false],
      ['b', true],
    ]);
    rerender({ items: ['a', 'b'] });
    expect(result.current.map((r) => [r.key, r.show])).toEqual([
      ['a', true],
      ['b', true],
    ]);
  });
});
