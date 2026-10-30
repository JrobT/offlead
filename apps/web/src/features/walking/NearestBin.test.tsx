import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { NearestBin as Found } from '@offlead/core';
import { BinNote } from './NearestBin';
import { FixTheMapHelp } from './FixTheMap';
import type { BinView, UseNearestBin } from './useNearestBin';

afterEach(cleanup);

const found: Found = {
  pin: { id: 'osm:n1', type: 'dog_bin', lat: 51.46, lng: -0.14 },
  distanceM: 243,
  bearing: 50,
  dogBin: true,
};
const LINE: [[number, number], [number, number]] = [
  [-0.15, 51.45],
  [-0.14, 51.46],
];
const bin = (view: BinView): UseNearestBin => ({
  view,
  shown: view.status !== 'idle',
  toggle: () => {},
});

describe('<BinNote>', () => {
  it('says nothing until asked, and keeps its live region mounted', () => {
    render(<BinNote bin={bin({ status: 'idle' })} units="km" />);
    expect(screen.getByRole('status').textContent).toBe('');
  });

  it('gives the distance and the compass point of a dog bin', () => {
    render(<BinNote bin={bin({ status: 'found', bin: found, line: LINE })} units="km" />);
    expect(screen.getByRole('status').textContent).toBe('Dog bin 240 m north-east.');
  });

  it('says a plain bin is only a bin, and uses miles when asked', () => {
    render(
      <BinNote
        bin={bin({
          status: 'found',
          bin: { ...found, dogBin: false, distanceM: 1609 },
          line: LINE,
        })}
        units="mi"
      />,
    );
    expect(screen.getByRole('status').textContent).toBe(
      'Nearest bin 1.0 mi north-east. No dog bin is mapped close by.',
    );
  });

  it('is calm with Location off, and offers the OpenStreetMap editor when nothing is mapped', () => {
    const { rerender } = render(<BinNote bin={bin({ status: 'noLocation' })} units="km" />);
    expect(screen.getByRole('status').textContent).toBe(
      "Location's off, so we can't tell where you are. Turn it on and try again.",
    );
    rerender(<BinNote bin={bin({ status: 'none', at: [-0.1428, 51.4606] })} units="km" />);
    expect(
      screen.getByRole('link', { name: 'Add one on OpenStreetMap' }).getAttribute('href'),
    ).toBe('https://www.openstreetmap.org/edit?editor=id#map=19/51.4606/-0.1428');
  });
});

describe('<FixTheMapHelp>', () => {
  it('says how, links to the editor at the place, and when fixes reach everyone', () => {
    render(<FixTheMapHelp at={[-0.1428, 51.4606]} />);
    const link = screen.getByRole('link', { name: 'Fix the map here' });
    expect(link.getAttribute('href')).toBe(
      'https://www.openstreetmap.org/edit?editor=id#map=19/51.4606/-0.1428',
    );
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toContain('noopener');
    expect(screen.getByTestId('fix-map').textContent).toContain('next weekly build');
  });
});
