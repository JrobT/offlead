import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DropPlaceControl } from './DropPlaceControl';

afterEach(cleanup);

const toggle = () => screen.getByTestId('drop-place-toggle');
const crosshair = () => screen.queryByTestId('drop-place-crosshair');

describe('<DropPlaceControl>', () => {
  it('shows the crosshair and confirm button while on, and hides them when toggled off', () => {
    render(<DropPlaceControl onDrop={vi.fn()} />);
    expect(crosshair()).toBeNull();
    expect(toggle().getAttribute('aria-pressed')).toBe('false');

    fireEvent.click(toggle());
    expect(crosshair()).not.toBeNull();
    expect(screen.getByTestId('drop-place-confirm')).not.toBeNull();
    expect(toggle().getAttribute('aria-pressed')).toBe('true');
    expect(document.activeElement).toBe(screen.getByTestId('drop-place-confirm'));

    fireEvent.click(toggle());
    expect(crosshair()).toBeNull();
    expect(toggle().getAttribute('aria-pressed')).toBe('false');
  });

  it('drops once on confirm, turns off and returns focus to the toggle', () => {
    const onDrop = vi.fn();
    render(<DropPlaceControl onDrop={onDrop} />);
    fireEvent.click(toggle());
    fireEvent.click(screen.getByRole('button', { name: 'Drop a place here' }));

    expect(onDrop).toHaveBeenCalledTimes(1);
    expect(crosshair()).toBeNull();
    expect(document.activeElement).toBe(toggle());
  });

  it('closes on Escape without dropping and returns focus to the toggle', () => {
    const onDrop = vi.fn();
    render(<DropPlaceControl onDrop={onDrop} />);
    fireEvent.click(toggle());
    fireEvent.keyDown(document, { key: 'Escape' });

    expect(crosshair()).toBeNull();
    expect(onDrop).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(toggle());
  });

  it('centres the crosshair on what a sheet leaves visible', () => {
    render(<DropPlaceControl onDrop={vi.fn()} bottomInset={200} />);
    fireEvent.click(toggle());
    expect(crosshair()?.style.top).toContain('200px');
  });

  it('says what to do while on, and nothing when off', () => {
    render(<DropPlaceControl onDrop={vi.fn()} />);
    const live = screen.getByTestId('drop-place-live');
    expect(live.textContent).toBe('');
    fireEvent.click(toggle());
    expect(live.textContent).toContain('Move the map until the cross is over the spot');
    fireEvent.click(toggle());
    expect(live.textContent).toBe('');
  });
});
