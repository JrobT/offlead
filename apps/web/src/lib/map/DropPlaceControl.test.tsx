import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DropPlaceControl } from './DropPlaceControl';

afterEach(cleanup);

describe('<DropPlaceControl>', () => {
  it('toggles the crosshair when the toggle is pressed', () => {
    const onDrop = vi.fn();
    render(<DropPlaceControl onDrop={onDrop} />);

    // Crosshair is hidden initially.
    expect(screen.queryByTestId('drop-place-crosshair')).not.toBeInTheDocument();

    // Press the toggle to turn on.
    const toggle = screen.getByRole('button', { name: 'Choose a spot for a place' });
    fireEvent.click(toggle);

    // Crosshair is now visible.
    expect(screen.getByTestId('drop-place-crosshair')).toBeTruthy();
  });

  it('hides the crosshair when toggled off again', () => {
    const onDrop = vi.fn();
    render(<DropPlaceControl onDrop={onDrop} />);

    const toggle = screen.getByRole('button', { name: 'Choose a spot for a place' });

    // Turn on.
    fireEvent.click(toggle);
    expect(screen.getByTestId('drop-place-crosshair')).toBeTruthy();

    // Turn off.
    fireEvent.click(toggle);
    expect(screen.queryByTestId('drop-place-crosshair')).not.toBeInTheDocument();
  });

  it('calls onDrop once when confirm is pressed and hides the mode', () => {
    const onDrop = vi.fn();
    render(<DropPlaceControl onDrop={onDrop} />);

    const toggle = screen.getByRole('button', { name: 'Choose a spot for a place' });

    // Turn on.
    fireEvent.click(toggle);

    // Press confirm.
    const confirm = screen.getByRole('button', { name: 'Drop a place here' });
    fireEvent.click(confirm);

    expect(onDrop).toHaveBeenCalledTimes(1);

    // Crosshair should be hidden (mode turned off).
    expect(screen.queryByTestId('drop-place-crosshair')).not.toBeInTheDocument();
  });

  it('Escape closes the mode and refocuses the toggle', () => {
    const onDrop = vi.fn();
    render(<DropPlaceControl onDrop={onDrop} />);

    const toggle = screen.getByRole('button', { name: 'Choose a spot for a place' });

    // Turn on.
    fireEvent.click(toggle);
    expect(screen.getByTestId('drop-place-crosshair')).toBeTruthy();

    // Press Escape.
    fireEvent.keyDown(document, { key: 'Escape' });

    // Mode should be off.
    expect(screen.queryByTestId('drop-place-crosshair')).not.toBeInTheDocument();
    expect(onDrop).not.toHaveBeenCalled();

    // Toggle should be focused again.
    expect(document.activeElement).toBe(toggle);
  });

  it('aria-pressed toggles', () => {
    render(<DropPlaceControl onDrop={() => {}} />);
    const toggle = screen.getByRole('button', { name: 'Choose a spot for a place' });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
  });

  it('live region text when on, empty when off', () => {
    const onDrop = vi.fn();
    render(<DropPlaceControl onDrop={onDrop} />);

    const toggle = screen.getByRole('button', { name: 'Choose a spot for a place' });

    // Initially the live region text is empty.
    const liveRegion = screen.getByTestId('drop-place-live');
    expect(liveRegion.textContent).toBe('');

    // Turn on.
    fireEvent.click(toggle);

    // Now the live region should have the drop-on text.
    expect(liveRegion.textContent).toContain('Move the map until the cross is over the spot');

    // Turn off.
    fireEvent.click(toggle);

    // Text should be empty again.
    expect(liveRegion.textContent).toBe('');
  });
});
