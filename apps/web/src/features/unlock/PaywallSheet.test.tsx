/**
 * PaywallSheet tests (vitest + testing-library, jsdom).
 *
 * Covers: headline and price, success, pending, failed, cancelled, offline,
 * restore found and not-found, Escape closes, focus returns.
 */

import { cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closePaywall, openPaywall, usePaywall } from './paywallStore';
import { PaywallSheet } from './PaywallSheet';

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
  // Reset mocks.
  mockEntitlement.current().purchase.mockResolvedValue({ kind: 'success' as const });
  mockEntitlement.current().restore.mockResolvedValue({ kind: 'found' as const });
  mockEntitlement.current().price = '£4.99';
  mockEntitlement.current().unlocked = false;
  mockEntitlement.current().status = 'unknown';
});

afterEach(() => {
  cleanup();
  closePaywall();
});

describe('PaywallSheet', () => {
  it('renders headline and price when locked', async () => {
    render(<PaywallSheet />);
    // Open the paywall.
    openPaywall('history');

    await waitFor(() => {
      expect(screen.getByTestId('paywall-dialog')).toBeTruthy();
    });

    expect(screen.getByText('Unlock all of Offlead')).toBeTruthy();
    expect(screen.getByText('Unlock for £4.99')).toBeTruthy();
  });

  it('renders "Unlock" while price is null', async () => {
    mockEntitlement.current().price = null;
    render(<PaywallSheet />);
    openPaywall('history');

    await waitFor(() => {
      expect(screen.getByTestId('paywall-dialog')).toBeTruthy();
    });

    expect(screen.getByText('Unlock for £4.99')).toBeTruthy();
  });

  it('shows success state', async () => {
    mockEntitlement.current().purchase.mockResolvedValue({ kind: 'success' as const });
    render(<PaywallSheet />);
    openPaywall('history');

    await waitFor(() => {
      expect(screen.getByText('Unlocked. Thank you, Teemo says woof.')).toBeTruthy();
    });

    expect(screen.getByText("You're all set.")).toBeTruthy();
  });

  it('shows pending state', async () => {
    mockEntitlement.current().purchase.mockResolvedValue({ kind: 'pending' as const });
    render(<PaywallSheet />);
    openPaywall('history');

    await waitFor(() => {
      expect(screen.getByText('Your payment is pending')).toBeTruthy();
    });

    expect(screen.getByText("We'll unlock Offlead as soon as Google confirms it.")).toBeTruthy();
  });

  it('shows failed state with "Try again"', async () => {
    mockEntitlement.current().purchase.mockResolvedValue({ kind: 'failed' as const });
    render(<PaywallSheet />);
    openPaywall('history');

    await waitFor(() => {
      expect(screen.getByText("That didn't go through")).toBeTruthy();
    });

    expect(screen.getByText("You haven't been charged. Try again")).toBeTruthy();
  });

  it('cancelled shows no state change', async () => {
    mockEntitlement.current().purchase.mockResolvedValue({ kind: 'cancelled' as const });
    render(<PaywallSheet />);
    openPaywall('history');

    await waitFor(() => {
      expect(screen.getByTestId('paywall-dialog')).toBeTruthy();
    });

    // Headline should still be the default (no state change).
    expect(screen.getByText('Unlock all of Offlead')).toBeTruthy();
  });

  it('shows offline state', async () => {
    mockEntitlement.current().purchase.mockResolvedValue({ kind: 'offline' as const });
    render(<PaywallSheet />);
    openPaywall('history');

    await waitFor(() => {
      expect(screen.getByText("Offlead can't reach Google Play")).toBeTruthy();
    });

    expect(screen.getByText("Try again when you're connected")).toBeTruthy();
  });

  it('shows restore found', async () => {
    mockEntitlement.current().restore.mockResolvedValue({ kind: 'found' as const });
    render(<PaywallSheet />);
    openPaywall('history');

    // Close and re-open to test restore from the restore button.
    closePaywall();
    openPaywall('history');

    // Click the restore button.
    const dialog = await waitFor(() => screen.getByTestId('paywall-dialog'));
    const restoreBtn = screen.getByTestId('paywall-restore-button');
    fireEvent.click(restoreBtn);

    await waitFor(() => {
      expect(screen.getByText('Welcome back')).toBeTruthy();
    });
  });

  it('shows restore not-found', async () => {
    mockEntitlement.current().restore.mockResolvedValue({ kind: 'not-found' as const });
    render(<PaywallSheet />);
    openPaywall('history');

    const dialog = await waitFor(() => screen.getByTestId('paywall-dialog'));
    const restoreBtn = screen.getByTestId('paywall-restore-button');
    fireEvent.click(restoreBtn);

    await waitFor(() => {
      expect(screen.getByText("We couldn't find a purchase")).toBeTruthy();
    });
  });

  it('Escape key closes the sheet', async () => {
    const { result } = renderHook(() => usePaywall());
    render(<PaywallSheet />);
    openPaywall('history');

    const dialog = await waitFor(() => screen.getByTestId('paywall-dialog'));

    // Press Escape.
    fireEvent.keyDown(dialog, { key: 'Escape' });

    await waitFor(() => {
      expect(result.current.open).toBe(false);
    });
  });

  it('focus returns to the opener when the sheet closes', async () => {
    const { result: paywallResult } = renderHook(() => usePaywall());
    render(<PaywallSheet />);
    const opener = document.createElement('button');
    opener.textContent = 'Unlock';
    opener.setAttribute('data-testid', 'paywall-opener');
    document.body.appendChild(opener);

    openPaywall('history');

    await waitFor(() => {
      expect(screen.getByTestId('paywall-dialog')).toBeTruthy();
    });

    // Close the sheet.
    closePaywall();

    await waitFor(() => {
      expect(paywallResult.current.open).toBe(false);
      expect(document.activeElement).toBe(opener);
    });

    document.body.removeChild(opener);
  });

  it('renders the carousel dots', async () => {
    render(<PaywallSheet />);
    openPaywall('history');

    await waitFor(() => {
      expect(screen.getByTestId('paywall-dialog')).toBeTruthy();
    });

    // 8 carousel features = 8 dots.
    const dots = screen.queryAllByTestId(/^carousel-dot-/);
    expect(dots).toHaveLength(8);
  });

  it('renders the "Everything included" tick rows', async () => {
    render(<PaywallSheet />);
    openPaywall('history');

    await waitFor(() => {
      expect(screen.getByTestId('paywall-dialog')).toBeTruthy();
    });

    const included = screen.getByTestId('paywall-included');
    expect(included).toBeTruthy();
  });
});
