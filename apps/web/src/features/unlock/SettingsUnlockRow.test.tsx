/**
 * SettingsUnlockRow tests (vitest + testing-library, jsdom).
 *
 * Covers: locked state shows unlock button with price,
 * unlocked state shows "Unlocked. Thank you",
 * and the restore purchase button is always present.
 */

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closePaywall, usePaywall } from './paywallStore';
import { SettingsUnlockRow } from './SettingsUnlockRow';

// Mock the entitlement hook.
const mockEntitlement = vi.hoisted(() => ({
  current: vi.fn(() => ({
    status: 'unknown',
    unlocked: false,
    price: '£4.99',
    purchase: vi.fn().mockResolvedValue({ kind: 'success' as const }),
    restore: vi.fn().mockResolvedValue({ kind: 'found' as const }),
    refresh: vi.fn(),
  })),
}));

vi.mock('../../lib/entitlement/useEntitlement', () => ({
  useEntitlement: () => mockEntitlement.current(),
}));

beforeEach(() => {
  closePaywall();
  mockEntitlement.current().price = '£4.99';
  mockEntitlement.current().unlocked = false;
  mockEntitlement.current().status = 'unknown';
});

afterEach(() => {
  cleanup();
  closePaywall();
});

describe('SettingsUnlockRow', () => {
  it('shows "Offlead Unlock" with price when locked', () => {
    render(<SettingsUnlockRow />);

    expect(screen.getByText(/Offlead Unlock/)).toBeTruthy();
    expect(screen.getByText('£4.99')).toBeTruthy();
  });

  it('shows "Unlock" button when locked', () => {
    render(<SettingsUnlockRow />);

    expect(
      screen.getByRole('button', { name: 'offlead-badges, locked. Opens Offlead Unlock.' }),
    ).toBeTruthy();
  });

  it('shows "Unlocked. Thank you" when unlocked', () => {
    mockEntitlement.current().unlocked = true;
    mockEntitlement.current().status = 'unlocked';
    render(<SettingsUnlockRow />);

    expect(screen.getByText('Unlocked. Thank you')).toBeTruthy();
  });

  it('does not show "Unlock" button when unlocked', () => {
    mockEntitlement.current().unlocked = true;
    mockEntitlement.current().status = 'unlocked';
    render(<SettingsUnlockRow />);

    expect(screen.queryByRole('button', { name: /Unlock/ })).toBeNull();
  });

  it('always shows "Restore purchase" button', () => {
    render(<SettingsUnlockRow />);

    expect(screen.getByRole('button', { name: 'Restore purchase' })).toBeTruthy();
  });

  it('opens the paywall when the Unlock button is clicked', () => {
    render(<SettingsUnlockRow />);

    const unlockBtn = screen.getByRole('button', {
      name: 'offlead-badges, locked. Opens Offlead Unlock.',
    });
    fireEvent.click(unlockBtn);

    const paywall = usePaywall();
    expect(paywall.open).toBe(true);
    expect(paywall.feature).toBe('offlead-badges');
  });
});
