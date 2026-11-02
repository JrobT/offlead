import { act, cleanup, render } from '@testing-library/react';
import { useState } from 'react';
import { Dialog, Modal, ModalOverlay } from 'react-aria-components';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { backAction } from './back';

const native = vi.hoisted(() => ({ isNative: true }));
const appPlugin = vi.hoisted(() => ({
  listener: undefined as undefined | (() => void),
  minimizeApp: vi.fn(),
  remove: vi.fn(),
}));

vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => native.isNative } }));
vi.mock('@capacitor/app', () => ({
  App: {
    addListener: vi.fn(async (_event: string, fn: () => void) => {
      appPlugin.listener = fn;
      return { remove: appPlugin.remove };
    }),
    minimizeApp: appPlugin.minimizeApp,
  },
}));

import { AndroidBackButton } from './AndroidBackButton';

describe('backAction', () => {
  it('minimizes from the root tab, whatever the history', () => {
    expect(backAction('/', 0)).toBe('minimize');
    expect(backAction('/', 3)).toBe('minimize');
  });
  it('minimizes from the first-run intro too, which stands in for Walk (T34)', () => {
    expect(backAction('/welcome', 0)).toBe('minimize');
  });
  it('goes back through history elsewhere', () => {
    expect(backAction('/stats', 1)).toBe('back');
    expect(backAction('/settings', 2)).toBe('back');
  });
  it('goes home, not out of the app, when there is no earlier entry', () => {
    expect(backAction('/stats', 0)).toBe('home');
  });
});

function TestDialog() {
  const [open, setOpen] = useState(true);
  return (
    <ModalOverlay isOpen={open} onOpenChange={setOpen} isDismissable>
      <Modal>
        <Dialog aria-label="Send this loop">
          <button type="button">Send link</button>
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}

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
    appPlugin.minimizeApp.mockClear();
    appPlugin.remove.mockClear();
  });

  it('minimizes the app (never closes it) from the root tab', async () => {
    setup(['/'], 0);
    await vi.waitFor(() => expect(appPlugin.listener).toBeDefined());
    act(() => appPlugin.listener?.());
    expect(appPlugin.minimizeApp).toHaveBeenCalledTimes(1);
  });

  it('steps back through history from Stats to Walk', async () => {
    const view = setup(['/', '/stats'], 1);
    await vi.waitFor(() => expect(appPlugin.listener).toBeDefined());
    act(() => appPlugin.listener?.());
    expect(view.getByTestId('where').textContent).toBe('/');
    expect(appPlugin.minimizeApp).not.toHaveBeenCalled();
    // And a second press, now on the root tab, minimizes.
    window.history.replaceState({ idx: 0 }, '');
    act(() => appPlugin.listener?.());
    expect(appPlugin.minimizeApp).toHaveBeenCalledTimes(1);
  });

  it('goes to Walk when a deep link opened the screen', async () => {
    const view = setup(['/stats'], 0);
    await vi.waitFor(() => expect(appPlugin.listener).toBeDefined());
    act(() => appPlugin.listener?.());
    expect(view.getByTestId('where').textContent).toBe('/');
    expect(appPlugin.minimizeApp).not.toHaveBeenCalled();
  });

  it('removes the listener on unmount', async () => {
    const view = setup(['/'], 0);
    await vi.waitFor(() => expect(appPlugin.listener).toBeDefined());
    view.unmount();
    await vi.waitFor(() => expect(appPlugin.remove).toHaveBeenCalledTimes(1));
  });

  it('closes an open dialog first and stays on the screen', async () => {
    window.history.replaceState({ idx: 1 }, '');
    const view = render(
      <MemoryRouter initialEntries={['/', '/loops']} initialIndex={1}>
        <AndroidBackButton />
        <TestDialog />
        <Routes>
          <Route path="*" element={<Where />} />
        </Routes>
      </MemoryRouter>,
    );
    await vi.waitFor(() => expect(appPlugin.listener).toBeDefined());
    expect(view.getByRole('dialog')).toBeTruthy();
    act(() => appPlugin.listener?.());
    await vi.waitFor(() => expect(view.queryByRole('dialog')).toBeNull());
    expect(view.getByTestId('where').textContent).toBe('/loops');
    // With the dialog gone, the next press steps back.
    act(() => appPlugin.listener?.());
    expect(view.getByTestId('where').textContent).toBe('/');
  });

  it('does nothing on the web', async () => {
    native.isNative = false;
    setup(['/'], 0);
    await new Promise((r) => setTimeout(r, 20));
    expect(appPlugin.listener).toBeUndefined();
  });
});
