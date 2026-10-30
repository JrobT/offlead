import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Suspense } from 'react';
import { Link, Route, Routes, useNavigate } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { lazyScreen } from './lazyScreen';
import { NAV_ATTRIBUTE, TransitionRouter } from './TransitionRouter';

interface FakeTransition {
  update: () => void;
  kind: string | null;
  finish: () => void;
}

let started: FakeTransition[] = [];

/** A stand-in for document.startViewTransition: runs the update at once, finishes on demand. */
function installViewTransitions() {
  started = [];
  const start = (update: () => void) => {
    let finish = () => undefined as void;
    const finished = new Promise<void>((resolve) => (finish = resolve));
    started.push({ update, kind: document.documentElement.getAttribute(NAV_ATTRIBUTE), finish });
    update();
    return {
      ready: Promise.resolve(),
      finished,
      updateCallbackDone: Promise.resolve(),
      skipTransition: () => finish(),
      types: new Set<string>(),
    };
  };
  Object.defineProperty(document, 'startViewTransition', { value: start, configurable: true });
}

function Home() {
  const navigate = useNavigate();
  return (
    <div>
      <h1>Home</h1>
      <Link to="/settings">Settings</Link>
      <Link to="/stats" replace>
        Stats
      </Link>
      <button onClick={() => void navigate('/?q=1', { replace: true })}>Query</button>
    </div>
  );
}

const Later = lazyScreen(() => Promise.resolve(() => <h1>Later</h1>));

function app(prepare?: (path: string) => Promise<unknown> | undefined) {
  return render(
    <TransitionRouter prepare={prepare}>
      <Suspense fallback={<p>fallback</p>}>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/stats" element={<h1>Stats</h1>} />
          <Route path="/settings" element={<Later />} />
        </Routes>
      </Suspense>
    </TransitionRouter>,
  );
}

beforeEach(() => {
  window.history.replaceState(null, '', '/');
  installViewTransitions();
});
afterEach(() => {
  cleanup();
  delete (document as { startViewTransition?: unknown }).startViewTransition;
  document.documentElement.removeAttribute(NAV_ATTRIBUTE);
});

describe('TransitionRouter (M1)', () => {
  it('runs a route change inside a view transition, named on <html> until it ends', async () => {
    app();
    await act(async () => fireEvent.click(screen.getByText('Stats')));
    expect(started).toHaveLength(1);
    expect(started[0]?.kind).toBe('tab');
    // The update rendered the new screen synchronously, inside the transition.
    expect(screen.getByRole('heading', { name: 'Stats' })).toBeTruthy();
    expect(document.documentElement.getAttribute(NAV_ATTRIBUTE)).toBe('tab');
    await act(async () => started[0]?.finish());
    expect(document.documentElement.hasAttribute(NAV_ATTRIBUTE)).toBe(false);
  });

  it('fetches the screen first, so the new frame never shows the Suspense fallback', async () => {
    const prepare = vi.fn(() => Later.preload());
    app(prepare);
    await act(async () => fireEvent.click(screen.getByText('Settings')));
    expect(prepare).toHaveBeenCalledWith('/settings');
    expect(started).toHaveLength(1);
    expect(started[0]?.kind).toBe('forward');
    expect(screen.getByRole('heading', { name: 'Later' })).toBeTruthy();
    expect(screen.queryByText('fallback')).toBeNull();
  });

  it('Back plays as back', async () => {
    app();
    await act(async () => fireEvent.click(screen.getByText('Settings')));
    await screen.findByRole('heading', { name: 'Later' });
    await act(async () => {
      window.history.back();
      await new Promise((resolve) => window.addEventListener('popstate', resolve, { once: true }));
    });
    expect(started.at(-1)?.kind).toBe('back');
    expect(screen.getByRole('heading', { name: 'Home' })).toBeTruthy();
  });

  it('a query change on the same screen does not transition', async () => {
    app();
    await act(async () => fireEvent.click(screen.getByText('Query')));
    expect(started).toHaveLength(0);
    expect(window.location.search).toBe('?q=1');
  });

  it('without View Transitions it just navigates', async () => {
    delete (document as { startViewTransition?: unknown }).startViewTransition;
    app();
    await act(async () => fireEvent.click(screen.getByText('Stats')));
    expect(await screen.findByRole('heading', { name: 'Stats' })).toBeTruthy();
    expect(document.documentElement.hasAttribute(NAV_ATTRIBUTE)).toBe(false);
  });
});

describe('lazyScreen', () => {
  it('renders a preloaded screen without suspending', async () => {
    const Screen = lazyScreen(() => Promise.resolve(() => <p>ready</p>));
    expect(Screen.loaded()).toBe(false);
    await Screen.preload();
    expect(Screen.loaded()).toBe(true);
    render(
      <Suspense fallback={<p>fallback</p>}>
        <Screen />
      </Suspense>,
    );
    expect(screen.getByText('ready')).toBeTruthy();
  });

  it('forgets a failed load so the next attempt retries', async () => {
    const load = vi
      .fn<() => Promise<() => React.JSX.Element>>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(() => <p>ready</p>);
    const Screen = lazyScreen(load);
    await expect(Screen.preload()).rejects.toThrow('offline');
    await Screen.preload();
    expect(load).toHaveBeenCalledTimes(2);
    expect(Screen.loaded()).toBe(true);
  });
});
