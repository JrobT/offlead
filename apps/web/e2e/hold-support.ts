import type { Page } from '@playwright/test';

// A frame mid-animation without a race (M23). `freezeAt` in motion-support pauses what is running
// when it is called, but an exit that lasts 200 ms can be over before a Playwright round trip
// arrives on a slow runner. Here the page itself pauses each animation inside `selector` the
// moment it starts (`transitionrun`, `animationstart`), `ms` into its run, so a test can arm it
// before the click and read the frame afterwards. `releaseFrames` lets everything play on.
//
// CSS transitions and Web Animations run on the document timeline, which Playwright's fake clock
// does not hold, so this works with `page.clock` installed.

/** From now on, animations that start inside `selector` stop `ms` in, until `releaseFrames`. */
export async function holdFrames(page: Page, selector: string, ms: number): Promise<void> {
  await page.evaluate(
    ([sel, at]) => {
      const w = window as unknown as { __held?: () => void };
      w.__held?.();
      const done = new WeakSet<Animation>();
      const pause = () => {
        for (const a of document.getAnimations()) {
          if (done.has(a) || a.playState === 'paused') continue;
          const target = (a.effect as KeyframeEffect | null)?.target as Element | null;
          if (!target?.closest?.(sel)) continue;
          if (a.effect?.getTiming().iterations === Infinity) continue;
          done.add(a);
          a.pause();
          a.currentTime = at;
        }
      };
      const events = ['transitionrun', 'animationstart'] as const;
      for (const name of events) document.addEventListener(name, pause, true);
      w.__held = () => {
        for (const name of events) document.removeEventListener(name, pause, true);
        for (const a of document.getAnimations()) if (a.playState === 'paused') a.play();
        w.__held = undefined;
      };
    },
    [selector, ms] as const,
  );
}

/** Stops holding, and lets every held animation play on. */
export async function releaseFrames(page: Page): Promise<void> {
  await page.evaluate(() => (window as unknown as { __held?: () => void }).__held?.());
}

/**
 * Waits until the held animations have stopped at their frame: the browser tells the page an
 * animation has started on the next frame, so a check straight after the click could see it at 0.
 */
export async function held(page: Page): Promise<void> {
  await page.waitForFunction(() => document.getAnimations().some((a) => a.playState === 'paused'));
}
