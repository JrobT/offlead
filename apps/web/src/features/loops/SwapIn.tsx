import { Component, createRef, type ReactNode } from 'react';
import { prefersReducedMotion } from '../../ui/motion/pop';
import type { MotionState } from '../../ui/motion/Presence';
import { BLUR_PX, dur, ease } from '../../ui/motion/tokens';
import './loopsMotion.css';

/** A still copy of the content that is leaving, and where its scrollers were scrolled to. */
interface Still {
  copy: HTMLElement;
  /** [element index in the copy, scrollLeft, scrollTop] for each scrolled element. */
  scrolls: [number, number, number][];
}

/** Attributes a still copy must not carry: it would answer a test id, an id or a motion wait. */
const STRIP = ['id', 'data-testid', 'data-motion', 'tabindex'] as const;

/** Copies `el` as it is now (before React removes it): a still, out of the accessibility tree. */
export function takeStill(el: HTMLElement): Still {
  const copy = el.cloneNode(true) as HTMLElement;
  const scrolls: [number, number, number][] = [];
  el.querySelectorAll('*').forEach((node, i) => {
    if (node.scrollLeft || node.scrollTop) scrolls.push([i, node.scrollLeft, node.scrollTop]);
  });
  for (const node of [copy, ...copy.querySelectorAll('*')]) {
    for (const name of STRIP) node.removeAttribute(name);
  }
  return { copy, scrolls };
}

const EASE_OUT = `cubic-bezier(${ease.out.join(', ')})`;

export interface SwapInProps {
  /**
   * What is showing (the set of loops, or "loading"). When it changes, the old content leaves
   * as a still copy over the new one, fading into a light blur, while the new content fades in
   * out of the blur. The same key re-renders in place, with no motion.
   */
  swapKey: string;
  children: ReactNode;
}

/**
 * The loops sheet's handover (M5 Shuffle, M9 loading to loops; DESIGN.md §5): the old content
 * fades out over dur-quick into a 4px blur, the new fades in out of it over dur-base. The old
 * one is a still copy taken just before React replaces it (`getSnapshotBeforeUpdate`, which only
 * a class has), laid over the new and out of the layout, so the sheet's height follows the new
 * content alone and nothing in the old copy can be focused, found or pressed. Web Animations
 * (no Motion), so the document timeline runs it even on Playwright's paused clock. Reduced
 * motion: a crossfade over dur-reduced, no blur.
 *
 * `data-motion` is `entering` while a swap plays, then `settled` (e2e `settled()`).
 */
export class SwapIn extends Component<SwapInProps, { motion: MotionState }> {
  override state = { motion: 'settled' as MotionState };
  private readonly content = createRef<HTMLDivElement>();
  private readonly ghosts = createRef<HTMLDivElement>();
  private playing: Animation[] = [];
  private turn = 0;

  override getSnapshotBeforeUpdate(prev: SwapInProps): Still | null {
    if (prev.swapKey === this.props.swapKey) return null;
    const el = this.content.current;
    if (!el || el.childElementCount === 0) return null;
    return takeStill(el);
  }

  override componentDidUpdate(_prev: SwapInProps, _state: unknown, still: Still | null): void {
    if (still) this.play(still);
  }

  override componentWillUnmount(): void {
    this.turn += 1;
    this.stop();
  }

  private stop() {
    for (const a of this.playing) a.cancel();
    this.playing = [];
    this.ghosts.current?.replaceChildren();
  }

  private play({ copy, scrolls }: Still) {
    const layer = this.ghosts.current;
    const content = this.content.current;
    if (!layer || !content) return;
    // A swap during a swap: the older copy goes at once, the newer one leaves from full.
    this.stop();
    const turn = ++this.turn;
    if (typeof copy.animate !== 'function' || typeof content.animate !== 'function') return;
    layer.replaceChildren(copy);
    const nodes = copy.querySelectorAll('*');
    for (const [i, left, top] of scrolls) {
      const node = nodes[i];
      if (node) {
        node.scrollLeft = left;
        node.scrollTop = top;
      }
    }

    const reduced = prefersReducedMotion();
    const blur = (px: number) => (reduced ? {} : { filter: `blur(${px}px)` });
    const out = copy.animate(
      [
        { opacity: 1, ...blur(0) },
        { opacity: 0, ...blur(BLUR_PX) },
      ],
      reduced
        ? { duration: dur.reduced, easing: 'linear', fill: 'forwards' }
        : { duration: dur.quick, easing: EASE_OUT, fill: 'forwards' },
    );
    const into = content.animate(
      [
        { opacity: 0, ...blur(BLUR_PX) },
        { opacity: 1, ...blur(0) },
      ],
      reduced
        ? { duration: dur.reduced, easing: 'linear' }
        : { duration: dur.base, easing: EASE_OUT },
    );
    this.playing = [out, into];
    this.setState({ motion: 'entering' });
    void Promise.allSettled([out.finished, into.finished]).then(() => {
      if (turn !== this.turn) return;
      this.playing = [];
      layer.replaceChildren();
      this.setState({ motion: 'settled' });
    });
  }

  override render() {
    return (
      <div className="ol-swap" data-testid="loop-swap" data-motion={this.state.motion}>
        <div ref={this.content}>{this.props.children}</div>
        {/* The still copy of what is leaving goes here: never focused, read or pressed. */}
        <div ref={this.ghosts} className="ol-swap-ghost" aria-hidden="true" inert />
      </div>
    );
  }
}
