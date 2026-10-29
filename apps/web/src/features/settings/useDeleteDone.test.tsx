// "All your data is deleted." never showed after the reload on a real phone (release test,
// 29 Oct): the reloaded Settings screen's first render was thrown away (the settings store
// published mid-render), and that render had already removed the flag. Here a sibling that
// suspends once makes React discard the first render in the same way.
import { act, cleanup, render, screen } from '@testing-library/react';
import { Suspense } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { DELETE_DONE_KEY } from './deleteAllData';
import { useDeleteDone } from './useDeleteDone';

afterEach(() => {
  cleanup();
  sessionStorage.clear();
});

function Notice({ renders }: { renders: boolean[] }) {
  const done = useDeleteDone();
  renders.push(done);
  return <p>{done ? 'done' : 'not done'}</p>;
}

function suspendOnce() {
  let release: () => void = () => {};
  let released = false;
  const gate = new Promise<void>((resolve) => {
    release = () => {
      released = true;
      resolve();
    };
  });
  function SuspendOnce() {
    if (!released) throw gate;
    return null;
  }
  return { SuspendOnce, release: () => act(async () => release()) };
}

describe('useDeleteDone', () => {
  it('still says done when the first render is thrown away', async () => {
    sessionStorage.setItem(DELETE_DONE_KEY, '1');
    const renders: boolean[] = [];
    const { SuspendOnce, release } = suspendOnce();
    render(
      <Suspense fallback={<p>loading</p>}>
        <Notice renders={renders} />
        <SuspendOnce />
      </Suspense>,
    );
    expect(screen.getByText('loading')).toBeTruthy();
    // Rendered (React 19 renders it again to prewarm), never committed.
    expect(renders.length).toBeGreaterThan(0);
    await release();
    // The render that is kept read the flag too.
    expect(screen.getByText('done')).toBeTruthy();
    // Cleared after commit: the next visit to Settings says nothing.
    expect(sessionStorage.getItem(DELETE_DONE_KEY)).toBeNull();
  });

  it('says nothing without the flag', () => {
    render(<Notice renders={[]} />);
    expect(screen.getByText('not done')).toBeTruthy();
  });
});
