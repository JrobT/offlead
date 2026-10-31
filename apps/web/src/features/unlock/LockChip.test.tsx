/**
 * LockChip tests (vitest + testing-library, jsdom).
 *
 * Tests: accessible name, click opens the paywall store.
 */

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closePaywall, openPaywall, usePaywall } from './paywallStore';
import { LockChip } from './LockChip';

beforeEach(() => {
  closePaywall();
});

afterEach(() => {
  cleanup();
  closePaywall();
});

describe('LockChip', () => {
  it('renders with the correct accessible name', () => {
    render(<LockChip feature="history" />);
    const button = screen.getByRole('button', {
      name: 'history, locked. Opens Offlead Unlock.',
    });
    expect(button).toBeTruthy();
    expect(button.tagName).toBe('BUTTON');
  });

  it('renders a visible "Unlock" label with a Lock icon', () => {
    render(<LockChip feature="stats" />);
    const button = screen.getByRole('button', { name: 'stats, locked. Opens Offlead Unlock.' });
    expect(button).toHaveTextContent('Unlock');
  });

  it('click opens the paywall store with the correct feature', () => {
    const { result } = renderHook(() => usePaywall());
    render(<LockChip feature="history" />);

    const button = screen.getByRole('button', {
      name: 'history, locked. Opens Offlead Unlock.',
    });

    expect(result.current.open).toBe(false);

    fireEvent.click(button);

    expect(result.current.open).toBe(true);
    expect(result.current.feature).toBe('history');
  });

  it('click with feature "offlead-badges" opens for that feature', () => {
    const { result } = renderHook(() => usePaywall());
    render(<LockChip feature="offlead-badges" />);

    fireEvent.click(
      screen.getByRole('button', {
        name: 'offlead-badges, locked. Opens Offlead Unlock.',
      }),
    );

    expect(result.current.open).toBe(true);
    expect(result.current.feature).toBe('offlead-badges');
  });

  it('has data-testid="lock-chip"', () => {
    render(<LockChip feature="gpx" />);
    const button = screen.getByRole('button', {
      name: 'gpx, locked. Opens Offlead Unlock.',
    });
    expect(button.getAttribute('data-testid')).toBe('lock-chip');
  });

  it('is a real <button> element (not a div)', () => {
    render(<LockChip feature="loop-options" />);
    const button = screen.getByRole('button');
    expect(button.tagName).toBe('BUTTON');
    expect(button.getAttribute('type')).toBe('button');
  });
});
