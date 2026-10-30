import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SwapIn, takeStill } from './SwapIn';

/**
 * jsdom has no Web Animations: this records each `animate()` call and lets the test finish them
 * all at once, as the document timeline would.
 */
function fakeAnimate() {
  const calls: { el: Element; keyframes: Keyframe[]; options: KeyframeAnimationOptions }[] = [];
  let resolve: () => void = () => {};
  const finished = new Promise<void>((r) => {
    resolve = r;
  });
  const cancel = vi.fn();
  Object.defineProperty(HTMLElement.prototype, 'animate', {
    configurable: true,
    value: function (this: Element, keyframes: Keyframe[], options: KeyframeAnimationOptions) {
      calls.push({ el: this, keyframes, options });
      return { finished, cancel } as unknown as Animation;
    },
  });
  return {
    calls,
    cancel,
    async finish() {
      resolve();
      await act(async () => {
        await finished;
      });
    },
  };
}

function reducedMotion(on: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: on && query.includes('reduce') }));
}

let anim: ReturnType<typeof fakeAnimate>;
beforeEach(() => {
  anim = fakeAnimate();
  reducedMotion(false);
});
afterEach(() => {
  cleanup();
  delete (HTMLElement.prototype as { animate?: unknown }).animate;
  vi.unstubAllGlobals();
});

const swap = () => screen.getByTestId('loop-swap');
const ghost = () => swap().querySelector('.ol-swap-ghost')!;

function Cards({ name }: { name: string }) {
  return (
    <div data-testid="loop-carousel" id="carousel" style={{ overflowX: 'auto' }}>
      <p data-testid="loop-card">{name}</p>
      <button type="button" tabIndex={0} aria-label="Next" />
    </div>
  );
}

describe('SwapIn', () => {
  it('renders new content in place, with no motion, while the key stays the same', () => {
    const { rerender } = render(
      <SwapIn swapKey="loops:a">
        <Cards name="A" />
      </SwapIn>,
    );
    rerender(
      <SwapIn swapKey="loops:a">
        <Cards name="A2" />
      </SwapIn>,
    );
    expect(screen.getByText('A2')).toBeTruthy();
    expect(anim.calls).toHaveLength(0);
    expect(ghost().childElementCount).toBe(0);
    expect(swap().dataset.motion).toBe('settled');
  });

  it('lays a still copy of the old content over the new, fades it into a blur, and clears it', async () => {
    const { rerender } = render(
      <SwapIn swapKey="loops:a">
        <Cards name="Old loop" />
      </SwapIn>,
    );
    // The old carousel was on its second card: the copy shows the same.
    screen.getByTestId('loop-carousel').scrollLeft = 240;
    rerender(
      <SwapIn swapKey="loops:b">
        <Cards name="New loop" />
      </SwapIn>,
    );
    // Only the new content answers to its test ids, ids and roles; the copy is hidden from all.
    expect(screen.getAllByTestId('loop-card')).toHaveLength(1);
    expect(screen.getByTestId('loop-card').textContent).toBe('New loop');
    const copy = ghost().firstElementChild as HTMLElement;
    expect(copy.textContent).toBe('Old loop');
    expect(copy.querySelector('[data-testid], [id], [tabindex]')).toBeNull();
    expect(ghost().getAttribute('aria-hidden')).toBe('true');
    expect(ghost().hasAttribute('inert')).toBe(true);
    expect((copy.firstElementChild as HTMLElement).scrollLeft).toBe(240);
    expect(swap().dataset.motion).toBe('entering');

    // Old out over dur-quick into a 4px blur; new in out of it over dur-base.
    const [out, into] = anim.calls;
    expect(out!.el).toBe(copy);
    expect(out!.keyframes).toEqual([
      { opacity: 1, filter: 'blur(0px)' },
      { opacity: 0, filter: 'blur(4px)' },
    ]);
    expect(out!.options).toMatchObject({ duration: 200, fill: 'forwards' });
    expect(into!.el).toBe(swap().firstElementChild);
    expect(into!.keyframes).toEqual([
      { opacity: 0, filter: 'blur(4px)' },
      { opacity: 1, filter: 'blur(0px)' },
    ]);
    expect(into!.options).toMatchObject({ duration: 250 });

    await anim.finish();
    expect(ghost().childElementCount).toBe(0);
    expect(swap().dataset.motion).toBe('settled');
  });

  it('crossfades without blur over dur-reduced under reduced motion', () => {
    reducedMotion(true);
    const { rerender } = render(
      <SwapIn swapKey="teemo">
        <p>Loading</p>
      </SwapIn>,
    );
    rerender(
      <SwapIn swapKey="loops:a">
        <Cards name="A" />
      </SwapIn>,
    );
    for (const call of anim.calls) {
      expect(call.options).toMatchObject({ duration: 150, easing: 'linear' });
      for (const frame of call.keyframes) expect(frame).not.toHaveProperty('filter');
    }
    expect(anim.calls).toHaveLength(2);
  });

  it('drops a copy still leaving when another swap comes, and stops when unmounted', () => {
    const { rerender, unmount } = render(
      <SwapIn swapKey="a">
        <p>One</p>
      </SwapIn>,
    );
    rerender(
      <SwapIn swapKey="b">
        <p>Two</p>
      </SwapIn>,
    );
    rerender(
      <SwapIn swapKey="c">
        <p>Three</p>
      </SwapIn>,
    );
    expect(anim.cancel).toHaveBeenCalledTimes(2);
    expect(ghost().childElementCount).toBe(1);
    expect(ghost().textContent).toBe('Two');
    unmount();
    expect(anim.cancel).toHaveBeenCalledTimes(4);
  });

  it('copies scroll positions by element order', () => {
    const el = document.createElement('div');
    el.innerHTML = '<div><span id="x"></span></div><div data-testid="s"></div>';
    document.body.append(el);
    (el.lastElementChild as HTMLElement).scrollTop = 30;
    const still = takeStill(el);
    expect(still.scrolls).toEqual([[2, 0, 30]]);
    expect(still.copy.innerHTML).toBe('<div><span></span></div><div></div>');
    el.remove();
  });
});
