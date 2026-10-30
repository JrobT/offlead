import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { LoopModesControl } from './LoopModesControl';

afterEach(cleanup);

describe('LoopModesControl', () => {
  it('closes when Tab moves on past the panel, which would cover the sheet (A1, 2.4.11)', () => {
    render(
      <div>
        <LoopModesControl modes={[]} onChange={() => {}} />
        <button>Resize loop options</button>
      </div>,
    );
    const toggle = screen.getByTestId('loop-modes-toggle');
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    const chip = screen.getByRole('button', { name: 'Well-lit' });
    fireEvent.blur(toggle, { relatedTarget: chip });
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    fireEvent.blur(chip, { relatedTarget: screen.getByRole('button', { name: /Resize/ }) });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
  });

  it('keeps its count badge in rem, so it grows with the text size (1.4.4)', () => {
    render(<LoopModesControl modes={['lit']} onChange={() => {}} />);
    const badge = screen.getByTestId('loop-modes-toggle').querySelector('span[aria-hidden]');
    expect(badge?.className).toContain('text-[0.75rem]');
    expect(badge?.className).not.toMatch(/\[\d+px\]/);
  });
});
