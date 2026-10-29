import { type Walk } from '@offlead/core';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../../lib/db/schema';
import { fixtureFinished, fixtureLoop } from '../summary/fixtures';
import { WALKING_PATH } from '../walking/paths';
import { historyStrings as t } from './historyStrings';
import { WALK_DETAIL_PATH, walkDetailPath } from './paths';
import { WalkDetail } from './WalkDetail';

// The GPX export hands its file to the platform's share provider: a spy here.
const shareFile = vi.hoisted(() =>
  vi.fn<(file: { blob: Blob; fileName: string }) => Promise<void>>(),
);
vi.mock('../../lib/platform/share', () => ({
  loadShareProvider: async () => ({ shareFile }),
}));

function Where() {
  const { state } = useLocation();
  return <p data-testid="state">{JSON.stringify(state)}</p>;
}

function renderAt(id: string) {
  return render(
    <MemoryRouter initialEntries={[walkDetailPath(id)]}>
      <Routes>
        <Route path={WALK_DETAIL_PATH} element={<WalkDetail />} />
        <Route path="/walks" element={<p>Walks list</p>} />
        <Route path={WALKING_PATH} element={<Where />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(async () => {
  await Promise.all([db.walks.clear(), db.favourites.clear(), db.loops.clear()]);
  await db.loops.put(fixtureLoop);
  shareFile.mockReset();
  shareFile.mockResolvedValue(undefined);
});
afterEach(cleanup);

describe('WalkDetail', () => {
  it('shows the route and the recorded stats', async () => {
    const w = fixtureFinished('w1', { durationSec: 41 * 60 });
    await db.walks.put(w);
    renderAt('w1');
    expect(
      await screen.findByRole('heading', { level: 1, name: fixtureLoop.autoName! }),
    ).toBeTruthy();
    expect(screen.getByTestId('route-preview')).toBeTruthy();
    expect(screen.getByTestId('detail-time').textContent).toBe('41\u00a0min');
    expect(screen.getByTestId('detail-distance').textContent).toBe(
      `${(w.distanceM / 1000).toFixed(1)}\u00a0km`,
    );
    expect(screen.getByTestId('detail-green').textContent).toBe('78%');
    expect(screen.getByTestId('detail-parks').textContent).toBe('3');
  });

  it('says so when the walk is missing or still a draft', async () => {
    await db.walks.put({ ...fixtureFinished('d'), recording: true } as Walk);
    renderAt('d');
    expect(await screen.findByText(t.detail.missingTitle)).toBeTruthy();
    cleanup();
    renderAt('nope');
    expect(await screen.findByText(t.detail.missingTitle)).toBeTruthy();
  });

  it('starts the walk again with the saved loop and no generation', async () => {
    await db.walks.put(fixtureFinished('w1'));
    renderAt('w1');
    fireEvent.click(await screen.findByRole('button', { name: t.detail.again }));
    const state = JSON.parse((await screen.findByTestId('state')).textContent!);
    expect(state.loopId).toBe(fixtureLoop.id);
    expect(state.loop.geometry).toBe(fixtureLoop.geometry);
  });

  it('hides "again" for a free walk with no saved loop', async () => {
    await db.walks.put(fixtureFinished('free', { loopId: null }));
    renderAt('free');
    await screen.findByTestId('detail-time');
    expect(screen.queryByRole('button', { name: t.detail.again })).toBeNull();
  });

  it('exports the walk as a GPX file with its loop name and route', async () => {
    const w = fixtureFinished('w1');
    await db.walks.put(w);
    renderAt('w1');
    fireEvent.click(await screen.findByRole('button', { name: t.detail.exportGpx }));
    await waitFor(() => expect(shareFile).toHaveBeenCalledTimes(1));
    const file = shareFile.mock.calls[0]![0];
    expect(file.fileName).toMatch(/^offlead-walk-\d{4}-\d{2}-\d{2}\.gpx$/);
    const gpx = await file.blob.text();
    expect(gpx).toContain(`<name>${fixtureLoop.autoName}</name>`);
    expect(gpx.split('<trkpt ').length - 1).toBe(w.track.length);
    expect(screen.queryByText(t.detail.exportFailed)).toBeNull();
  });

  it('says so, in plain words, when the file could not be made', async () => {
    await db.walks.put(fixtureFinished('w1'));
    shareFile.mockRejectedValueOnce(new Error('disk full'));
    renderAt('w1');
    fireEvent.click(await screen.findByRole('button', { name: t.detail.exportGpx }));
    expect(await screen.findByText(t.detail.exportFailed)).toBeTruthy();
    // And again: the button works after a failure, and the message goes.
    fireEvent.click(screen.getByRole('button', { name: t.detail.exportGpx }));
    await waitFor(() => expect(screen.queryByText(t.detail.exportFailed)).toBeNull());
  });

  it('deletes only after the confirm dialog, and "Keep walk" keeps it', async () => {
    await db.walks.put(fixtureFinished('w1'));
    renderAt('w1');
    fireEvent.click(await screen.findByRole('button', { name: t.detail.delete }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toContain(t.confirmDelete.title);
    fireEvent.click(screen.getByRole('button', { name: t.confirmDelete.cancel }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(await db.walks.get('w1')).toBeDefined();

    fireEvent.click(screen.getByRole('button', { name: t.detail.delete }));
    fireEvent.click(await screen.findByRole('button', { name: t.confirmDelete.confirm }));
    expect(await screen.findByText('Walks list')).toBeTruthy();
    expect(await db.walks.get('w1')).toBeUndefined();
  });

  it("is the page's main landmark, and the delete dialog is described by its body", async () => {
    await db.walks.put(fixtureFinished('w1', { durationSec: 41 * 60 }));
    renderAt('w1');
    expect(await screen.findByRole('main')).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: t.detail.delete }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.getAttribute('aria-describedby')).toBe('delete-walk-body');
    expect(document.getElementById('delete-walk-body')?.textContent).toBe(t.confirmDelete.body);
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('button', { name: t.confirmDelete.cancel }),
      ),
    );
  });
});
