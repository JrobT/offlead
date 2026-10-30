import { createRef } from 'react';
import { readFileSync } from 'node:fs';
import path from 'node:path';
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
    const button = screen.getByRole('button', { name: /Start walk/ });
    expect(screen.getAllByTestId('loading-dot')).toHaveLength(3);
    // Announced to screen readers through an indeterminate progress bar.
    const progress = screen.getByRole('progressbar', { name: 'Loading' });
    expect(progress).toBeTruthy();
    expect(button.contains(progress)).toBe(true);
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

describe('Chip tick', () => {
  it('shows a tick only with `tick`, open and on while selected', () => {
    const { rerender } = render(<Chip isSelected={false}>Paved</Chip>);
    expect(screen.queryByTestId('chip-tick')).toBeNull();
    rerender(
      <Chip tick isSelected={false}>
        Paved
      </Chip>,
    );
    const tick = screen.getByTestId('chip-tick');
    expect(tick.getAttribute('aria-hidden')).toBe('true');
    expect(tick.hasAttribute('data-on')).toBe(false);
    rerender(
      <Chip tick isSelected>
        Paved
      </Chip>,
    );
    expect(screen.getByTestId('chip-tick').hasAttribute('data-on')).toBe(true);
    expect(screen.getByTestId('chip-tick').querySelector('svg')?.hasAttribute('data-on')).toBe(
      true,
    );
    // The tick is hidden from screen readers: the name stays the label.
    expect(screen.getByRole('button', { name: 'Paved' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('pops when it becomes selected, not when it mounts selected', () => {
    const animate = vi.fn();
    const original = HTMLElement.prototype.animate;
    HTMLElement.prototype.animate = animate as unknown as typeof original;
    try {
      const { rerender } = render(<Chip isSelected>On</Chip>);
      expect(animate).not.toHaveBeenCalled();
      rerender(<Chip isSelected={false}>On</Chip>);
      expect(animate).not.toHaveBeenCalled();
      rerender(<Chip isSelected>On</Chip>);
      expect(animate).toHaveBeenCalledTimes(1);
      expect(animate.mock.calls[0]?.[0]).toEqual({ scale: ['0.94', '1'] });
    } finally {
      HTMLElement.prototype.animate = original;
    }
  });
});

describe('Chip disabled and selected', () => {
  it('uses the disabled label colour, not the selected one', () => {
    render(
      <Chip isDisabled isSelected>
        30 min
      </Chip>,
    );
    const cls = screen.getByRole('button', { name: '30 min' }).className;
    expect(cls).toContain('data-[disabled]:data-[selected]:text-text-disabled');
    expect(cls).toContain('data-[disabled]:data-[selected]:bg-surface');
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

describe('props and refs pass through', () => {
  it('Button forwards ref, aria and data props', () => {
    const ref = createRef<HTMLButtonElement>();
    render(
      <Button ref={ref} aria-describedby="hint" data-testid="go">
        Go
      </Button>,
    );
    expect(ref.current).toBe(screen.getByTestId('go'));
    expect(ref.current?.getAttribute('aria-describedby')).toBe('hint');
  });

  it('Chip forwards ref and aria props', () => {
    const ref = createRef<HTMLButtonElement>();
    render(
      <Chip ref={ref} aria-label="Thirty minutes">
        30
      </Chip>,
    );
    expect(ref.current).toBe(screen.getByRole('button', { name: 'Thirty minutes' }));
  });

  it('Segmented forwards ref to the radio group', () => {
    const ref = createRef<HTMLDivElement>();
    render(
      <Segmented
        ref={ref}
        aria-label="Goal"
        options={[
          { value: 'a', label: 'A' },
          { value: 'b', label: 'B' },
        ]}
      />,
    );
    expect(ref.current).toBe(screen.getByRole('radiogroup', { name: 'Goal' }));
  });

  it('Badge spreads span props and its ref', () => {
    const ref = createRef<HTMLSpanElement>();
    render(
      <Badge ref={ref} aria-label="Dog bins" title="Bins" data-testid="b">
        2
      </Badge>,
    );
    expect(ref.current).toBe(screen.getByTestId('b'));
    expect(ref.current?.title).toBe('Bins');
  });
});

describe('reduced motion', () => {
  it('main.tsx wraps the whole app in MotionConfig reducedMotion="user"', () => {
    const main = readFileSync(path.resolve(import.meta.dirname, '../main.tsx'), 'utf8');
    expect(main).toMatch(/<MotionConfig reducedMotion="user">/);
    expect(main.indexOf('<MotionConfig')).toBeLessThan(main.indexOf('<App'));
  });

  it('components switch their transitions off under prefers-reduced-motion', () => {
    render(
      <>
        <Button>Go</Button>
        <Chip>30</Chip>
        <Segmented
          aria-label="Goal"
          defaultValue="a"
          options={[
            { value: 'a', label: 'A' },
            { value: 'b', label: 'B' },
          ]}
        />
      </>,
    );
    // The press and glide classes carry their own reduced-motion form (styles/motion.css).
    expect(screen.getByRole('button', { name: 'Go' }).className).toContain('ol-press');
    expect(screen.getByRole('button', { name: '30' }).className).toContain('ol-press');
    expect(screen.getByTestId('segment-thumb').className).toContain('ol-glide');
    const css = readFileSync(path.resolve(import.meta.dirname, '../styles/motion.css'), 'utf8');
    const reduced = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'));
    expect(reduced).toMatch(/\.ol-press,\s*\.ol-glide,[^{]*\{\s*transition: none;/);
  });

  it('loading shows a static ellipsis variant for reduced motion', () => {
    render(<Button isLoading>Go</Button>);
    const progress = screen.getByRole('progressbar', { name: 'Loading' });
    expect(progress.textContent).toContain('…');
    expect(progress.innerHTML).toContain('motion-reduce:inline');
    expect(progress.innerHTML).toContain('motion-reduce:hidden');
  });
});

describe('Segmented thumb', () => {
  it('moves with the selection and arrow keys', () => {
    render(
      <Segmented
        aria-label="Goal"
        defaultValue="time"
        options={[
          { value: 'time', label: 'Time' },
          { value: 'steps', label: 'Steps' },
        ]}
      />,
    );
    const thumb = screen.getByTestId('segment-thumb');
    expect(thumb.style.transform).toBe('translateX(0%)');
    const time = screen.getByRole('radio', { name: 'Time' });
    time.focus();
    fireEvent.keyDown(time, { key: 'ArrowRight' });
    expect((screen.getByRole('radio', { name: 'Steps' }) as HTMLInputElement).checked).toBe(true);
    expect(thumb.style.transform).toBe('translateX(100%)');
  });
});

describe('Segmented at large text', () => {
  const options = [
    { value: 'a', label: 'Kilometres' },
    { value: 'b', label: 'Miles' },
  ];

  it('breaks labels between words only', () => {
    render(<Segmented aria-label="Units" defaultValue="a" options={options} />);
    const radio = screen.getByRole('radio', { name: 'Kilometres' }).closest('label')!;
    expect(radio.className).toContain('[overflow-wrap:break-word]');
    expect(radio.className).not.toContain('anywhere');
  });

  it('stacks the segments in one column when the row overflows', () => {
    const scroll = vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(300);
    const client = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(200);
    try {
      render(<Segmented aria-label="Units" defaultValue="b" options={options} />);
      const group = screen.getByRole('radiogroup');
      expect(group.getAttribute('data-stacked')).toBe('true');
      expect(group.style.gridTemplateColumns).toBe('minmax(0, 1fr)');
      expect(screen.getByTestId('segment-thumb').style.transform).toBe('translateY(100%)');
    } finally {
      scroll.mockRestore();
      client.mockRestore();
    }
  });

  it('stays in a row when it fits', () => {
    render(<Segmented aria-label="Units" defaultValue="a" options={options} />);
    expect(screen.getByRole('radiogroup').getAttribute('data-stacked')).toBeNull();
  });
});

describe('focus ring variant', () => {
  it('also matches :focus-visible, so plain buttons and links show a ring', () => {
    const css = readFileSync(path.join(__dirname, '../styles/global.css'), 'utf8');
    const line = css.split('\n').find((l) => l.startsWith('@custom-variant focusring'));
    expect(line).toContain(':focus-visible');
    expect(line).toContain('[data-focus-visible]');
  });
});
