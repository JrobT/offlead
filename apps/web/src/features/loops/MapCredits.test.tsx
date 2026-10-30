import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { MapCredits } from './MapCredits';

afterEach(cleanup);

const button = () => screen.getByRole('button', { name: 'Map credits' });

describe('<MapCredits>, the compact attribution', () => {
  it('is one button, closed: no credit text on the map until it is pressed', () => {
    render(<MapCredits />);
    expect(button().getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByTestId('credits-panel')).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('opens a panel with the same text and links as the map’s own credit line', () => {
    render(<MapCredits />);
    fireEvent.click(button());
    expect(button().getAttribute('aria-expanded')).toBe('true');
    const panel = screen.getByTestId('credits-panel');
    expect(panel.textContent).toBe(
      '© OpenStreetMap contributors · OpenFreeMap · OpenMapTiles · © openrouteservice by HeiGIT · © Natural England',
    );
    expect(screen.getByRole('link', { name: 'Natural England' }).getAttribute('href')).toContain(
      'data.gov.uk/dataset/05fa192a-06ba-4b2b-b98c-5b6bec5ff638',
    );
    expect(screen.getByRole('link', { name: 'OpenStreetMap' }).getAttribute('href')).toBe(
      'https://www.openstreetmap.org/copyright',
    );
    expect(screen.getByRole('link', { name: 'OpenFreeMap' }).getAttribute('href')).toBe(
      'https://openfreemap.org',
    );
    expect(screen.getByRole('link', { name: 'OpenMapTiles' }).getAttribute('href')).toBe(
      'https://openmaptiles.org',
    );
    for (const link of screen.getAllByRole('link')) {
      expect(link.getAttribute('target')).toBe('_blank');
      expect(link.getAttribute('rel')).toContain('noopener');
    }
    expect(button().getAttribute('aria-controls')).toBe(panel.id);
  });

  it('closes on a second press, on Escape (and hands focus back), and on a press elsewhere', () => {
    render(
      <div>
        <MapCredits />
        <p>Elsewhere</p>
      </div>,
    );
    fireEvent.click(button());
    fireEvent.click(button());
    expect(screen.queryByTestId('credits-panel')).toBeNull();

    fireEvent.click(button());
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('credits-panel')).toBeNull();
    expect(document.activeElement).toBe(button());

    fireEvent.click(button());
    fireEvent.pointerDown(screen.getByText('Elsewhere'));
    expect(screen.queryByTestId('credits-panel')).toBeNull();

    // A press inside the panel (on a link, say) leaves it open.
    fireEvent.click(button());
    fireEvent.pointerDown(screen.getByRole('link', { name: 'OpenFreeMap' }));
    expect(screen.getByTestId('credits-panel')).toBeTruthy();
  });

  it('closes when Tab moves on past it, so focus never goes under the panel (A1, 2.4.11)', () => {
    render(
      <div>
        <MapCredits />
        <button>Next control</button>
      </div>,
    );
    fireEvent.click(button());
    const link = screen.getByRole('link', { name: 'OpenFreeMap' });
    // Into the panel: it stays open.
    fireEvent.blur(button(), { relatedTarget: link });
    expect(screen.getByTestId('credits-panel')).toBeTruthy();
    // On past it: it closes.
    fireEvent.blur(link, { relatedTarget: screen.getByRole('button', { name: 'Next control' }) });
    expect(screen.queryByTestId('credits-panel')).toBeNull();
  });

  it('opens upwards by default (for a sheet’s edge) and downwards when asked', () => {
    render(<MapCredits />);
    fireEvent.click(button());
    expect(screen.getByTestId('credits-panel').className).toContain('bottom-full');
    cleanup();
    render(<MapCredits placement="below" />);
    fireEvent.click(button());
    expect(screen.getByTestId('credits-panel').className).toContain('top-full');
  });

  it('is a 48 px target and lets the caller place it and name it', () => {
    render(<MapCredits className="absolute top-4" label="About this map" />);
    const named = screen.getByRole('button', { name: 'About this map' });
    expect(named.className).toContain('size-touch');
    expect(screen.getByTestId('sheet-credits').className).toContain('absolute');
  });
});
