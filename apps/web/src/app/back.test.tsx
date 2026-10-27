import { act, cleanup, render } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { backAction } from './back';

const native = vi.hoisted(() => ({ isNative: true }));
const appPlugin = vi.hoisted(() => ({
  listener: undefined as undefined | (() => void),
  exitApp: vi.fn(),
  remove: vi.fn(),
}));

vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => native.isNative } }));
vi.mock('@capacitor/app', () => ({
  App: {
    addListener: vi.fn(async (_event: string, fn: () => void) => {
      appPlugin.listener = fn;
      return { remove: appPlugin.remove };
    }),
    exitApp: appPlugin.exitApp,
  },
}));

import { AndroidBackButton } from './AndroidBackButton';

describe('backAction', () => {
  it('exits from the root tab, whatever the history', () => {
    expect(backAction('/', 0)).toBe('exit');
    expect(backAction('/', 3)).toBe('exit');
  });
  it('goes back through history elsewhere', () => {
    expect(backAction('/stats', 1)).toBe('back');
    expect(backAction('/settings', 2)).toBe('back');
  });
  it('goes home, not out of the app, when there is no earlier entry', () => {
    expect(backAction('/stats', 0)).toBe('home');
  });
});

function Where() {
  return <output data-testid="where">{useLocation().pathname}</output>;
}

function setup(entries: string[], index: number) {
  // MemoryRouter doesn't write window.history.state, so mirror what the
  // browser router would: idx is the position in the stack.
  window.history.replaceState({ idx: index }, '');
  return render(
    <MemoryRouter initialEntries={entries} initialIndex={index}>
      <AndroidBackButton />
      <Routes>
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('AndroidBackButton', () => {
  afterEach(cleanup);

  beforeEach(() => {
    native.isNative = true;
    appPlugin.listener = undefined;
    appPlugin.exitApp.mockClear();
    appPlugin.remove.mockClear();
  });

  it('exits the app from the root tab', async () => {
    setup(['/'], 0);
    await vi.waitFor(() => expect(appPlugin.listener).toBeDefined());
    act(() => appPlugin.listener?.());
    expect(appPlugin.exitApp).toHaveBeenCalledTimes(1);
  });

  it('steps back through history from Stats to Walk', async () => {
    const view = setup(['/', '/stats'], 1);
    await vi.waitFor(() => expect(appPlugin.listener).toBeDefined());
    act(() => appPlugin.listener?.());
    expect(view.getByTestId('where').textContent).toBe('/');
    expect(appPlugin.exitApp).not.toHaveBeenCalled();
    // And a second press, now on the root tab, leaves.
    window.history.replaceState({ idx: 0 }, '');
    act(() => appPlugin.listener?.());
    expect(appPlugin.exitApp).toHaveBeenCalledTimes(1);
  });

  it('goes to Walk when a deep link opened the screen', async () => {
    const view = setup(['/stats'], 0);
    await vi.waitFor(() => expect(appPlugin.listener).toBeDefined());
    act(() => appPlugin.listener?.());
    expect(view.getByTestId('where').textContent).toBe('/');
    expect(appPlugin.exitApp).not.toHaveBeenCalled();
  });

  it('removes the listener on unmount', async () => {
    const view = setup(['/'], 0);
    await vi.waitFor(() => expect(appPlugin.listener).toBeDefined());
    view.unmount();
    await vi.waitFor(() => expect(appPlugin.remove).toHaveBeenCalledTimes(1));
  });

  it('does nothing on the web', async () => {
    native.isNative = false;
    setup(['/'], 0);
    await new Promise((r) => setTimeout(r, 20));
    expect(appPlugin.listener).toBeUndefined();
  });
});
