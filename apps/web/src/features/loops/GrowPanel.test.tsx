import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { GrowPanel } from './GrowPanel';

afterEach(cleanup);

const panel = (open: boolean) => (
  <GrowPanel open={open} origin="10px 20px" data-testid="panel">
    hello
  </GrowPanel>
);

describe('<GrowPanel>', () => {
  it('renders nothing while closed, and the panel open, with its origin at the button', () => {
    const { rerender } = render(panel(false));
    expect(screen.queryByTestId('panel')).toBeNull();
    rerender(panel(true));
    const el = screen.getByTestId('panel');
    expect(el.getAttribute('data-state')).toBe('open');
    expect(el.classList.contains('ol-grow')).toBe(true);
    expect(el.style.transformOrigin).toBe('10px 20px');
    expect(el.hasAttribute('inert')).toBe(false);
  });

  it('plays its exit, inert, then unmounts (at once where nothing animates)', async () => {
    const { rerender } = render(panel(true));
    const el = screen.getByTestId('panel');
    // A transition that is running when it closes holds it until it has finished.
    let finish: () => void = () => undefined;
    const running = new Promise<void>((resolve) => (finish = resolve));
    el.getAnimations = () => [{ playState: 'running', finished: running } as unknown as Animation];
    rerender(panel(false));
    expect(screen.getByTestId('panel').getAttribute('data-state')).toBe('closed');
    expect(screen.getByTestId('panel').hasAttribute('inert')).toBe(true);
    expect(screen.getByTestId('panel').getAttribute('data-motion')).toBe('exiting');
    el.getAnimations = () => [];
    await act(async () => {
      finish();
      await running;
    });
    expect(screen.queryByTestId('panel')).toBeNull();
  });

  it('opening again while it leaves brings it back', () => {
    const { rerender } = render(panel(true));
    const el = screen.getByTestId('panel');
    el.getAnimations = () => [
      { playState: 'running', finished: new Promise(() => undefined) } as unknown as Animation,
    ];
    rerender(panel(false));
    rerender(panel(true));
    expect(screen.getByTestId('panel').getAttribute('data-state')).toBe('open');
    expect(screen.getByTestId('panel').hasAttribute('inert')).toBe(false);
  });
});
