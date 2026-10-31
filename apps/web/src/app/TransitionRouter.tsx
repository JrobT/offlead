import {
  startTransition,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { flushSync } from 'react-dom';
import {
  Router,
  UNSAFE_createBrowserHistory as createBrowserHistory,
  type Location,
  type NavigationType,
} from 'react-router';
import { fastMotionOn } from './e2eMotionFlag';
import { currentHint, navKind, type NavKind } from './navTransition';

interface RouterState {
  action: NavigationType;
  location: Location;
}

/**
 * How long a navigation waits for its screen's chunk before it shows the screen anyway (the
 * screen then arrives in the transition's live new frame). The likely chunks are preloaded at
 * idle, so this only matters on a slow first visit.
 */
export const PREPARE_WAIT_MS = 400;

/** The `<html>` attribute that names the running transition, for the CSS (styles/screens.css). */
export const NAV_ATTRIBUTE = 'data-nav';

function canTransition(): boolean {
  return (
    typeof document !== 'undefined' &&
    typeof document.startViewTransition === 'function' &&
    document.visibilityState === 'visible' &&
    // The e2e suite's fast motion (app/e2eMotion.ts) cuts. Dev builds only: gone from production.
    !(import.meta.env.DEV && fastMotionOn())
  );
}

let running: ReturnType<Document['startViewTransition']> | null = null;

/**
 * Plays `update` as a screen transition of `kind`: the browser captures the old screen, `update`
 * renders the new one synchronously, and styles/screens.css animates the two. `<html data-nav>`
 * names the kind while it runs (and is the e2e "settled" signal: gone means done).
 */
function playTransition(kind: NavKind, update: () => void): void {
  const html = document.documentElement;
  html.setAttribute(NAV_ATTRIBUTE, kind);
  const transition = document.startViewTransition(update);
  running = transition;
  // Skipped (another navigation started, the page was hidden): not an error.
  transition.ready.catch(() => undefined);
  void transition.finished
    .catch(() => undefined)
    .then(() => {
      if (running !== transition) return;
      running = null;
      html.removeAttribute(NAV_ATTRIBUTE);
    });
}

/**
 * Input works during every animation (DESIGN.md §5), but while a View Transition runs the
 * browser hit-tests only `<html>`, so a tap would be lost. A touch or click during one ends it at
 * once, and the click that lands on `<html>` is passed on to the control under the finger.
 * Keys are unaffected (focus is not hit-tested).
 */
let tapEndedTransition = false;

const CONTROLS = [
  'a[href]',
  'button',
  'input',
  'select',
  'textarea',
  'label',
  ...['button', 'link', 'tab', 'radio', 'checkbox', 'switch', 'option', 'menuitem'].map(
    (role) => `[role="${role}"]`,
  ),
].join(', ');

function onPointerDown(): void {
  if (!running) return;
  running.skipTransition();
  tapEndedTransition = true;
}

function onClick(event: MouseEvent): void {
  if (!tapEndedTransition) return;
  tapEndedTransition = false;
  if (event.target !== document.documentElement) return;
  const control = document
    .elementFromPoint(event.clientX, event.clientY)
    ?.closest<HTMLElement>(CONTROLS);
  if (!control) return;
  event.stopPropagation();
  control.click();
}

/** Listens for taps during transitions; once, for the app's one router. */
function useTapsDuringTransitions(): void {
  useEffect(() => {
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('click', onClick, true);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('click', onClick, true);
    };
  }, []);
}

/**
 * React Router's `<BrowserRouter>` with screen transitions (DESIGN.md §5, "Screens", M1). React
 * Router's own `viewTransition` option needs a data router; this app uses the declarative one,
 * so the transition is started here, where every navigation passes (links, `navigate()`, the
 * browser's and Android's Back), rather than at each link.
 *
 * - A route change whose kind `navKind` names runs as a View Transition: the screen's chunk is
 *   fetched first (`prepare`, up to PREPARE_WAIT_MS) while the old screen stays up and usable,
 *   then the new one renders inside the transition with `flushSync`.
 * - Anything else (a query change on the same screen, a browser without View Transitions, the
 *   navigations a gate makes before the first screen has settled) renders as before, in a React
 *   transition. No JS beyond this file is added to the first load: the motion is CSS.
 */
export function TransitionRouter({
  children,
  prepare,
}: {
  children: ReactNode;
  /** Fetches what the screen at a path needs to render at once; undefined if nothing. */
  prepare?: (pathname: string) => Promise<unknown> | undefined;
}) {
  const [history] = useState(() => createBrowserHistory({ v5Compat: true }));
  const [state, setState] = useState<RouterState>(() => ({
    action: history.action,
    location: history.location,
  }));
  // `latest` is the last navigation asked for; `shown` the one on screen (or being rendered).
  const latest = useRef(state);
  const shown = useRef(state);
  const prepareRef = useRef(prepare);
  // The first screen settles first: navigations its gates make on mount just cut.
  const settledRef = useRef(false);
  useTapsDuringTransitions();
  useEffect(() => {
    prepareRef.current = prepare;
    settledRef.current = true;
  });

  useLayoutEffect(
    () =>
      history.listen(({ action, location, delta }) => {
        const next: RouterState = { action, location };
        const from = latest.current.location.pathname;
        latest.current = next;
        const kind = settledRef.current
          ? navKind({ from, to: location.pathname, action, delta }, currentHint())
          : null;
        if (!kind || !canTransition()) {
          shown.current = next;
          startTransition(() => setState(next));
          return;
        }
        const show = () => {
          // A later navigation has already been shown (or is on its way): nothing to animate.
          if (latest.current === shown.current) return;
          playTransition(kind, () => {
            const target = latest.current;
            if (target === shown.current) return;
            shown.current = target;
            flushSync(() => setState(target));
          });
        };
        const ready = prepareRef.current?.(location.pathname);
        if (!ready) {
          show();
          return;
        }
        let waited: ReturnType<typeof setTimeout> | undefined;
        void Promise.race([
          ready.catch(() => undefined),
          new Promise((resolve) => (waited = setTimeout(resolve, PREPARE_WAIT_MS))),
        ]).then(() => {
          clearTimeout(waited);
          show();
        });
      }),
    [history],
  );

  return (
    <Router location={state.location} navigationType={state.action} navigator={history}>
      {children}
    </Router>
  );
}
