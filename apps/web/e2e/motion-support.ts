import { expect, type Locator } from '@playwright/test';

// The motion "settled" convention (DESIGN.md §5): specs wait on state, never on time.
//
// - Pieces whose motion JS tracks (ui/motion/Presence) carry `data-motion`: `entering`, `exiting`
//   or `settled`.
// - CSS-only pieces (press, the segmented glide, a chip's pop and tick) have no attribute: they
//   are settled when no finite animation in them is running (`getAnimations()`).
//
// `settled()` waits for both. CSS transitions and Web Animations run on the document timeline,
// which Playwright's fake clock does not hold, so this works with `page.clock` installed or
// paused (Motion's own animations do stall on a paused clock: lessons CI-E2E, a11y-audit).

/** Waits until `target` and everything in it has stopped moving. */
export async function settled(target: Locator): Promise<void> {
  await target.evaluate(async (el) => {
    const running = () =>
      el
        .getAnimations({ subtree: true })
        .filter((a) => a.playState === 'running' && a.effect?.getTiming().iterations !== Infinity);
    for (let left = running(); left.length > 0; left = running()) {
      await Promise.allSettled(left.map((a) => a.finished));
    }
  });
  // A Presence flips to settled (or unmounts) a microtask after its last transition ends.
  await expect(
    target.locator('xpath=descendant-or-self::*[@data-motion and @data-motion!="settled"]'),
  ).toHaveCount(0);
}

/**
 * Freezes every finite animation in `target` at `ms` from its start, for a frame mid-animation
 * (a screenshot, a position check). Call `settled()` afterwards only after `release()`.
 */
export async function freezeAt(target: Locator, ms: number): Promise<void> {
  await target.evaluate((el, at) => {
    for (const a of el.getAnimations({ subtree: true })) {
      if (a.effect?.getTiming().iterations === Infinity) continue;
      a.pause();
      a.currentTime = at;
    }
  }, ms);
}

/** Lets animations frozen by `freezeAt` play on. */
export async function release(target: Locator): Promise<void> {
  await target.evaluate((el) => {
    for (const a of el.getAnimations({ subtree: true })) if (a.playState === 'paused') a.play();
  });
}
