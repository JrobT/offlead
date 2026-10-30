import { lazy, useState, type ComponentType } from 'react';

export interface LazyScreen {
  (): React.JSX.Element;
  /** Fetches the screen's chunk (once); after it resolves the screen renders without suspending. */
  preload: () => Promise<unknown>;
  /** True once the chunk has arrived. */
  loaded: () => boolean;
}

/**
 * A screen in a chunk of its own (the shell budget, SPEC §13) that can be fetched ahead of
 * rendering. `React.lazy` alone suspends on its first render even when the chunk is already in,
 * which would show the empty Suspense fallback in a screen transition's new frame (M1); a screen
 * preloaded here renders at once instead.
 *
 * A failed load is forgotten, so the next attempt (a navigation, Reload) tries again.
 */
export function lazyScreen(load: () => Promise<ComponentType>): LazyScreen {
  let loaded: ComponentType | undefined;
  let pending: Promise<ComponentType> | undefined;
  const preload = () =>
    (pending ??= load().then(
      (component) => (loaded = component),
      (error: unknown) => {
        pending = undefined;
        throw error;
      },
    ));
  const Lazy = lazy(() => preload().then((component) => ({ default: component })));

  function Screen() {
    // Chosen once per mount: switching from the lazy wrapper to the loaded component later
    // would remount the screen and lose its state.
    const [Component] = useState<ComponentType>(() => loaded ?? Lazy);
    return <Component />;
  }
  return Object.assign(Screen, { preload, loaded: () => loaded !== undefined });
}
