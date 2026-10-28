import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RecenterButton } from './RecenterButton';

afterEach(cleanup);

describe('<RecenterButton>', () => {
  it('renders nothing while it is not visible, so there is nothing to tab to', () => {
    const { container } = render(<RecenterButton visible={false} onPress={vi.fn()} />);
    expect(container.firstChild).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('is a named 48 px button that calls onPress', () => {
    const onPress = vi.fn();
    render(<RecenterButton visible onPress={onPress} label="Re-centre on this loop" />);
    const button = screen.getByRole('button', { name: 'Re-centre on this loop' });
    expect(button.className).toContain('size-touch');
    expect(button.getAttribute('type')).toBe('button');
    fireEvent.click(button);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('has a default name, and takes a class from the screen that places it', () => {
    render(<RecenterButton visible onPress={vi.fn()} className="absolute right-4" />);
    expect(screen.getByRole('button', { name: 'Re-centre map' }).className).toContain('absolute');
  });
});
