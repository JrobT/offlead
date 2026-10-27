import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Badge } from './Badge';
import { Button } from './Button';
import { Chip } from './Chip';
import { Segmented } from './Segmented';

afterEach(cleanup);

describe('Button', () => {
  it('renders each variant with its label', () => {
    for (const variant of ['primary', 'secondary', 'quiet'] as const) {
      const { unmount } = render(<Button variant={variant}>Go</Button>);
      expect(screen.getByRole('button', { name: 'Go' }).getAttribute('data-variant')).toBe(variant);
      unmount();
    }
  });

  it('calls onPress when pressed', () => {
    const onPress = vi.fn();
    render(<Button onPress={onPress}>Start walk</Button>);
    fireEvent.click(screen.getByRole('button', { name: 'Start walk' }));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('is disabled and ignores presses when disabled', () => {
    const onPress = vi.fn();
    render(
      <Button isDisabled onPress={onPress}>
        Start walk
      </Button>,
    );
    const button = screen.getByRole('button', { name: 'Start walk' }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    expect(onPress).not.toHaveBeenCalled();
  });

  it('shows three dots while loading, keeps its label for assistive tech, and ignores presses', () => {
    const onPress = vi.fn();
    render(
      <Button isLoading onPress={onPress}>
        Start walk
      </Button>,
    );
    const button = screen.getByRole('button', { name: 'Start walk' });
    expect(screen.getAllByTestId('loading-dot')).toHaveLength(3);
    expect(button.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(button);
    expect(onPress).not.toHaveBeenCalled();
  });

  it('has no loading dots when not loading', () => {
    render(<Button>Start walk</Button>);
    expect(screen.queryAllByTestId('loading-dot')).toHaveLength(0);
  });

  it('exposes forced demo states for the gallery', () => {
    render(<Button demo="pressed">Start walk</Button>);
    expect(screen.getByRole('button').getAttribute('data-demo')).toBe('pressed');
  });
});

describe('Chip', () => {
  it('toggles selection', () => {
    const onChange = vi.fn();
    render(<Chip onChange={onChange}>30 min</Chip>);
    const chip = screen.getByRole('button', { name: '30 min' });
    expect(chip.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(chip);
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it('reports selected and disabled', () => {
    render(
      <>
        <Chip isSelected>On</Chip>
        <Chip isDisabled>Off</Chip>
      </>,
    );
    expect(screen.getByRole('button', { name: 'On' }).getAttribute('aria-pressed')).toBe('true');
    expect((screen.getByRole('button', { name: 'Off' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('Segmented', () => {
  const options = [
    { value: 'time', label: 'Time' },
    { value: 'steps', label: 'Steps' },
  ];

  it('is a radio group with one selected option', () => {
    render(<Segmented aria-label="Goal" defaultValue="time" options={options} />);
    expect(screen.getByRole('radiogroup', { name: 'Goal' })).toBeTruthy();
    expect((screen.getByRole('radio', { name: 'Time' }) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole('radio', { name: 'Steps' }) as HTMLInputElement).checked).toBe(false);
  });

  it('changes value on click', () => {
    const onChange = vi.fn();
    render(
      <Segmented aria-label="Goal" defaultValue="time" onChange={onChange} options={options} />,
    );
    fireEvent.click(screen.getByRole('radio', { name: 'Steps' }));
    expect(onChange).toHaveBeenCalledWith('steps');
  });
});

describe('Badge', () => {
  it('adds the Estimate label to the off-lead variant only', () => {
    const { rerender } = render(<Badge variant="estimate">Off-lead likely</Badge>);
    expect(screen.getByText('Estimate')).toBeTruthy();
    rerender(<Badge variant="green">62% green</Badge>);
    expect(screen.queryByText('Estimate')).toBeNull();
  });
});
