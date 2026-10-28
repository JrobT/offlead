import { act, cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { strings } from '../strings';
import { LazyOutlet } from './LazyOutlet';
import { StaleBanner } from './StaleBanner';
import {
  RELOAD_KEY,
  RELOAD_WINDOW_MS,
  guardImport,
  handleStaleChunk,
  isChunkError,
  resetStaleChunkState,
  type StaleDeps,
} from './staleChunk';

const memory = () => {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
  };
};

function deps(over: Partial<StaleDeps> = {}): StaleDeps & { reload: ReturnType<typeof vi.fn> } {
  return {
    now: () => 1_000_000,
    storage: memory(),
    reload: vi.fn(),
    isNative: () => false,
    isRecording: () => false,
    ...over,
  } as StaleDeps & { reload: ReturnType<typeof vi.fn> };
}

beforeEach(resetStaleChunkState);
afterEach(cleanup);

describe('isChunkError', () => {
  it.each([
    'Failed to fetch dynamically imported module: https://x/assets/a-1.js',
    'error loading dynamically imported module',
    'Importing a module script failed.',
    'Failed to load module script: Expected a JavaScript module script but the server responded with a MIME type of "text/html".',
  ])('recognises %s', (message) => {
    expect(isChunkError(new TypeError(message))).toBe(true);
  });
  it('leaves other errors alone', () => {
    expect(isChunkError(new Error('boom'))).toBe(false);
    expect(isChunkError('Failed to fetch dynamically imported module')).toBe(false);
  });
});

describe('handleStaleChunk', () => {
  it('reloads once', () => {
    const d = deps();
    expect(handleStaleChunk(d)).toBe('reloading');
    expect(handleStaleChunk(d)).toBe('reloading');
    expect(d.reload).toHaveBeenCalledTimes(1);
    expect(d.storage?.getItem(RELOAD_KEY)).toBe('1000000');
  });

  it('does not loop: a failure soon after a reload does not reload again', () => {
    const storage = memory();
    const first = deps({ storage });
    handleStaleChunk(first);
    // The page reloaded (module state is fresh) and the chunk is still missing.
    resetStaleChunkState();
    const second = deps({ storage, now: () => 1_000_000 + RELOAD_WINDOW_MS - 1 });
    expect(handleStaleChunk(second)).toBe('blocked');
    expect(second.reload).not.toHaveBeenCalled();
  });

  it('may reload again once the window has passed (a later deploy)', () => {
    const storage = memory();
    handleStaleChunk(deps({ storage }));
    resetStaleChunkState();
    const later = deps({ storage, now: () => 1_000_000 + RELOAD_WINDOW_MS });
    expect(handleStaleChunk(later)).toBe('reloading');
    expect(later.reload).toHaveBeenCalledTimes(1);
  });

  it('does not reload without sessionStorage to guard it', () => {
    const d = deps({ storage: null });
    expect(handleStaleChunk(d)).toBe('blocked');
    expect(d.reload).not.toHaveBeenCalled();
  });

  it('does not reload while a walk is recording, and shows the banner instead', () => {
    const d = deps({ isRecording: () => true });
    render(<StaleBanner />);
    expect(screen.queryByRole('status')).toBeNull();
    act(() => void handleStaleChunk(d));
    expect(d.reload).not.toHaveBeenCalled();
    expect(d.storage?.getItem(RELOAD_KEY)).toBeNull();
    expect(screen.getByRole('button', { name: strings.updated.banner })).toBeTruthy();
  });

  it('does nothing in the Android app', () => {
    const d = deps({ isNative: () => true });
    expect(handleStaleChunk(d)).toBe('ignored');
    expect(d.reload).not.toHaveBeenCalled();
  });
});

describe('guardImport', () => {
  it('passes a good import through', async () => {
    await expect(guardImport(() => Promise.resolve(7))).resolves.toBe(7);
  });

  it('rethrows an error that is not a chunk failure', async () => {
    await expect(guardImport(() => Promise.reject(new Error('boom')))).rejects.toThrow('boom');
  });

  it('rethrows a chunk failure it may not reload for, so the boundary can show Reload', async () => {
    // jsdom's sessionStorage is real: claim the window first so the default deps are blocked.
    sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
    const error = new TypeError('Failed to fetch dynamically imported module: /assets/a.js');
    await expect(guardImport(() => Promise.reject(error))).rejects.toBe(error);
    sessionStorage.clear();
  });
});

describe('LazyOutlet', () => {
  it('shows an error state with a Reload button when a screen fails', () => {
    const Broken = () => {
      throw new TypeError('Failed to fetch dynamically imported module');
    };
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    render(
      <MemoryRouter>
        <Routes>
          <Route element={<LazyOutlet />}>
            <Route index element={<Broken />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByRole('heading', { name: strings.updated.title })).toBeTruthy();
    expect(screen.getByRole('button', { name: strings.updated.action })).toBeTruthy();
    quiet.mockRestore();
  });
});
