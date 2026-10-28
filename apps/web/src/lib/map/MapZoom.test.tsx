import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MapZoom } from './MapZoom';

afterEach(cleanup);

describe('<MapZoom>', () => {
  it('is a named group of two 48 px buttons that zoom in and out', () => {
    const onZoomIn = vi.fn();
    const onZoomOut = vi.fn();
    render(<MapZoom onZoomIn={onZoomIn} onZoomOut={onZoomOut} />);
    expect(screen.getByRole('group', { name: 'Map zoom' })).toBeTruthy();
    const zoomIn = screen.getByRole('button', { name: 'Zoom in' });
    const zoomOut = screen.getByRole('button', { name: 'Zoom out' });
    expect(zoomIn.className).toContain('size-touch');
    expect(zoomOut.className).toContain('size-touch');
    fireEvent.click(zoomIn);
    expect(onZoomIn).toHaveBeenCalledTimes(1);
    expect(onZoomOut).not.toHaveBeenCalled();
    fireEvent.click(zoomOut);
    expect(onZoomOut).toHaveBeenCalledTimes(1);
  });
});
