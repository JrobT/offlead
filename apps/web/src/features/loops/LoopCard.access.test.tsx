import { bboxOfLines, type AccessLandFeature, type Loop } from '@offlead/core';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LONDON_QUERY, makeLoops } from './fixtures';
import { AccessLandNote, LoopCard } from './LoopCard';
import { decodeLoopLine } from './polyline';
import { loopStrings } from './loopStrings';

// The loader and the dog-data config are the seams: the card asks "does this loop cross open
// access land?" and these say what the tiles held.
const mocks = vi.hoisted(() => ({
  load: vi.fn<() => Promise<AccessLandFeature[]>>(),
  urls: vi.fn<() => unknown>(),
}));
vi.mock('../../lib/dogData/access', () => ({ loadAccessLand: mocks.load }));
vi.mock('../../lib/dogData/config', () => ({ configuredDogData: mocks.urls }));

afterEach(cleanup);
beforeEach(() => {
  mocks.load.mockReset();
  mocks.urls.mockReset();
  mocks.urls.mockReturnValue({ access: 'https://data.test/access-gb.pmtiles' });
  mocks.load.mockResolvedValue([]);
});

const [base] = makeLoops(LONDON_QUERY) as [Loop, ...Loop[]];
const withLivestock: Loop = { ...base, livestockM: 400 } as Loop;

/** A polygon covering the whole loop (and some), as the tiles would hold it. */
function landOver(loop: Loop): AccessLandFeature {
  const [w, s, e, n] = bboxOfLines([decodeLoopLine(loop.geometry)], 200);
  return {
    type: 'Feature',
    properties: { tile: '11/0/0' },
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [w, s],
          [e, s],
          [e, n],
          [w, n],
          [w, s],
        ],
      ],
    },
  };
}

const show = (loop: Loop) => render(<LoopCard loop={loop} units="km" position={1} count={3} />);

describe('the open access land line on a loop card (T41)', () => {
  it('shows the title and the gist when the loop crosses open access land: no more than the livestock line it replaces', async () => {
    mocks.load.mockResolvedValue([landOver(base)]);
    show(base);
    const note = await screen.findByTestId('loop-access-land');
    expect(note.textContent).toMatch(/^(Dogs on a lead here|Lead near livestock)\. /);
    expect(note.textContent).toContain('Part of this loop crosses open access land.');
    expect(note.textContent).toContain('Check signs on the day.');
    // The long wording and the link wait for "About this loop" (the card's height is fragile).
    expect(within(note).queryByRole('link')).toBeNull();
    expect(note.textContent!.length).toBeLessThanOrEqual(loopStrings.livestock.length + 8);
  });

  it('shows nothing when the loop is not on open access land, and asks the tiles for its own area only', async () => {
    show(base);
    await waitFor(() => expect(mocks.load).toHaveBeenCalledTimes(1));
    const [bbox, urls] = mocks.load.mock.calls[0] as unknown as [number[], unknown];
    const [w, s, e, n] = bboxOfLines([decodeLoopLine(base.geometry)]);
    expect(bbox[0]).toBeLessThanOrEqual(w);
    expect(bbox[1]).toBeLessThanOrEqual(s);
    expect(bbox[2]).toBeGreaterThanOrEqual(e);
    expect(bbox[3]).toBeGreaterThanOrEqual(n);
    expect(urls).toEqual({ access: 'https://data.test/access-gb.pmtiles' });
    expect(screen.queryByTestId('loop-access-land')).toBeNull();
  });

  it('shows nothing for a boundary graze (under about 100 m inside)', async () => {
    // A 30 m square on a point of the loop: the line crosses it for 30 m or so, nowhere near 100.
    const line = decodeLoopLine(base.geometry);
    const [lng, lat] = line[Math.floor(line.length / 2)]!;
    const dy = 15 / 111_195;
    const dx = 15 / (111_195 * Math.cos((lat * Math.PI) / 180));
    const graze: AccessLandFeature = {
      type: 'Feature',
      properties: { tile: '11/0/0' },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [lng - dx, lat - dy],
            [lng + dx, lat - dy],
            [lng + dx, lat + dy],
            [lng - dx, lat + dy],
            [lng - dx, lat - dy],
          ],
        ],
      },
    };
    mocks.load.mockResolvedValue([graze]);
    show(base);
    await waitFor(() => expect(mocks.load).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByTestId('loop-access-land')).toBeNull();
  });

  it('makes no request and shows nothing without dog-data config (no claim)', async () => {
    mocks.urls.mockReturnValue(null);
    show(base);
    await new Promise((r) => setTimeout(r, 20));
    expect(mocks.load).not.toHaveBeenCalled();
    expect(screen.queryByTestId('loop-access-land')).toBeNull();
  });

  it('shows nothing when the tiles fail to load', async () => {
    mocks.load.mockRejectedValue(new Error('offline'));
    show(base);
    await waitFor(() => expect(mocks.load).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByTestId('loop-access-land')).toBeNull();
  });

  it('takes the place of the livestock line: a loop on both gets one lead line, not two', async () => {
    show(withLivestock);
    // Farmland alone: the livestock line.
    expect(screen.getByTestId('loop-livestock')).toBeTruthy();
    expect(screen.queryByTestId('loop-access-land')).toBeNull();
    cleanup();
    mocks.load.mockResolvedValue([landOver(withLivestock)]);
    show(withLivestock);
    await screen.findByTestId('loop-access-land');
    expect(screen.queryByTestId('loop-livestock')).toBeNull();
  });
});

describe('<AccessLandNote>, by the phone’s own date', () => {
  it('on the card: the title, whichever the season, and the gist', () => {
    render(<AccessLandNote now={new Date(2026, 4, 12)} />);
    expect(screen.getByTestId('loop-access-land').textContent).toBe(
      'Dogs on a lead here. Part of this loop crosses open access land. Check signs on the day.',
    );
    cleanup();
    render(<AccessLandNote now={new Date(2026, 9, 30)} />);
    expect(screen.getByTestId('loop-access-land').textContent).toBe(
      'Lead near livestock. Part of this loop crosses open access land. Check signs on the day.',
    );
  });

  it('in the details: the full banner from the audit, with the link, from 1 March to 31 July', () => {
    render(<AccessLandNote detail now={new Date(2026, 4, 12)} />);
    const note = screen.getByTestId('loop-access-land-detail');
    expect(note.textContent).toContain(
      'Dogs on a lead here. Part of this loop crosses open access land. Until 31 July, keep your dog on a lead of 2 metres or less, and near livestock at any time of year. Check signs on the day.',
    );
    const link = within(note).getByRole('link', { name: loopStrings.accessLand.link });
    expect(link.getAttribute('href')).toBe(
      'https://www.gov.uk/right-of-way-open-access-land/use-your-right-to-roam',
    );
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toContain('noopener');
  });

  it('in the details, from 1 August to the end of February: the lead near livestock, and the season', () => {
    render(<AccessLandNote detail now={new Date(2026, 9, 30)} />);
    const note = screen.getByTestId('loop-access-land-detail');
    expect(note.textContent).toContain(
      'Lead near livestock. Part of this loop crosses open access land. Keep your dog on a lead of 2 metres or less near livestock. From 1 March to 31 July it is needed everywhere on this land. Check signs on the day.',
    );
  });

  it('is guidance only: never "required by law", and always "check signs"', () => {
    for (const detail of [false, true]) {
      for (const month of [0, 2, 6, 7, 11]) {
        cleanup();
        render(<AccessLandNote detail={detail} now={new Date(2026, month, 15)} />);
        const text = screen.getByTestId(
          detail ? 'loop-access-land-detail' : 'loop-access-land',
        ).textContent!;
        expect(text).not.toMatch(/required|law|illegal|banned|must/i);
        expect(text).toContain('Check signs on the day.');
      }
    }
  });
});
