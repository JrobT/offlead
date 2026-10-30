import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { focusAfterClose, useFocusRescue } from './useFocusRescue';

afterEach(cleanup);

/** A box whose button is swapped for another, or removed, as `step` changes. */
function Swapper({ step }: { step: 'shuffle' | 'retry' | 'gone' }) {
  const box = useRef<HTMLDivElement>(null);
  useFocusRescue(
    () => box.current,
    () => box.current?.querySelector('button') ?? document.querySelector<HTMLElement>('h1'),
  );
  return (
    <>
      <h1>Loops</h1>
      <div ref={box}>
        {step === 'shuffle' && <button key="shuffle">Shuffle</button>}
        {step === 'retry' && <button key="retry">Try again in 30 s</button>}
      </div>
      <button>Elsewhere</button>
    </>
  );
}

describe('useFocusRescue', () => {
  it('moves focus to the control that took the place of the focused one', async () => {
    const { rerender } = render(<Swapper step="shuffle" />);
    act(() => screen.getByRole('button', { name: 'Shuffle' }).focus());
    rerender(<Swapper step="retry" />);
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: /Try again/ })),
    );
  });

  it('lands on a heading (a landing point, no tab stop of its own) when nothing took its place', async () => {
    const { rerender } = render(<Swapper step="shuffle" />);
    act(() => screen.getByRole('button', { name: 'Shuffle' }).focus());
    rerender(<Swapper step="gone" />);
    const heading = screen.getByRole('heading', { name: 'Loops' });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    expect(heading.getAttribute('tabindex')).toBe('-1');
  });

  it('leaves focus alone when it had already moved on', async () => {
    const { rerender } = render(<Swapper step="shuffle" />);
    act(() => screen.getByRole('button', { name: 'Elsewhere' }).focus());
    rerender(<Swapper step="retry" />);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Elsewhere' }));
  });
});

describe('focusAfterClose', () => {
  it('waits for the dialog to go, then focuses the target if focus was lost', async () => {
    const page = (open: boolean) => (
      <>
        <h2>My places</h2>
        {open && <div data-testid="dialog" />}
      </>
    );
    const { rerender } = render(page(true));
    focusAfterClose(
      () => !document.querySelector('[data-testid=dialog]'),
      () => screen.getByRole('heading', { name: 'My places' }),
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(document.activeElement).toBe(document.body);
    rerender(page(false));
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'My places' })),
    );
  });
});
