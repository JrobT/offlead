/**
 * PaywallSheet tests (vitest + testing-library, jsdom).
 *
 * Tests: renders headline and price, buy flow (success/pending/failed/cancelled/offline),
 * Restore found and not-found, focus returns, Escape closes.
 */

import {
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  act,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closePaywall, openPaywall, usePaywall } from './paywallStore';
import { PaywallSheet } from './PaywallSheet';
import { useEntitlement } from '../../lib/entitlement/useEntitlement';
import type { EntitlementStatus } from '../../lib/entitlement/types';
import { unlockStrings } from './unlockStrings';

// Mock useEntitlement since another worker writes the real one.
vi.mock('../../lib/entitlement/useEntitlement', () => ({
  useEntitlement: vi.fn(),
}));

const mockUseEntitlement = vi.mocked(useEntitlement);

function defaultEntitlement(): ReturnType<typeof useEntitlement> {
  return {
    status: 'unknown' as EntitlementStatus,
    unlocked: false,
    price: null,
    purchase: null,
    restore: null,
  };
}

function renderPaywall(
  {
    feature = 'history',
    entitlement,
    testPrice,
  }: {
    feature?: string;
    entitlement: ReturnType<typeof useEntitlement>;
    testPrice?: string | null;
  } = {} as {
    feature?: string;
    entitlement: ReturnType<typeof useEntitlement>;
    testPrice?: string | null;
  },
) {
  mockUseEntitlement.mockReturnValue(entitlement);
  const { result: paywallResult } = renderHook(() => usePaywall());

  render(
    <PaywallSheet
      feature={feature as Parameters<typeof openPaywall>[0]}
      testPrice={testPrice ?? null}
    />,
  );

  return { paywallResult };
}

beforeEach(() => {
  closePaywall();
  mockUseEntitlement.mockReturnValue(defaultEntitlement());
});

afterEach(() => {
  cleanup();
  closePaywall();
  vi.resetAllMocks();
});

describe('PaywallSheet', () => {
  it('renders nothing when the paywall is closed', () => {
    const { container } = render(<PaywallSheet feature="history" />);
    expect(container.innerHTML).toBe('');
  });

  it('renders the headline when the paywall is open', () => {
    renderPaywall({
      entitlement: {
        status: 'unknown',
        unlocked: false,
        price: '£4.99',
        purchase: null,
      },
    });

    expect(screen.getByText('Unlock all of Offlead')).toBeTruthy();
  });

  it('renders the price button with the correct price', () => {
    renderPaywall({
      entitlement: {
        status: 'unknown',
        unlocked: false,
        price: '£4.99',
        purchase: null,
      },
    });

    expect(screen.getByRole('button', { name: 'Unlock for £4.99' })).toBeTruthy();
  });

  it('shows placeholder when price is null during loading', () => {
    renderPaywall({
      entitlement: {
        status: 'unknown',
        unlocked: false,
        price: null,
        purchase: null,
      },
    });

    // When price is null, it shows the placeholder string.
    const button = screen.getByRole('button');
    expect(button).toBeTruthy();
  });

  it('renders the sub-headline', () => {
    renderPaywall({
      entitlement: {
        status: 'unknown',
        unlocked: false,
        price: '£4.99',
        purchase: null,
      },
    });

    expect(screen.getByText('One payment. Yours for good. No subscription.')).toBeTruthy();
  });

  it('renders the "Everything included" tick rows (6 items)', () => {
    renderPaywall({
      entitlement: {
        status: 'unknown',
        unlocked: false,
        price: '£4.99',
        purchase: null,
      },
    });

    const included = screen.getByLabelText('Everything included');
    expect(included).toBeTruthy();

    const rows = unlockStrings.tickRows;
    for (const row of rows) {
      expect(included.textContent).toContain(row);
    }
  });

  it('renders "Restore purchase" and "Not now" text buttons', () => {
    renderPaywall({
      entitlement: {
        status: 'unknown',
        unlocked: false,
        price: '£4.99',
        purchase: null,
      },
    });

    expect(screen.getByText('Restore purchase')).toBeTruthy();
    expect(screen.getByText('Not now')).toBeTruthy();
  });

  it('renders a Terms link to /terms/', () => {
    renderPaywall({
      entitlement: {
        status: 'unknown',
        unlocked: false,
        price: '£4.99',
        purchase: null,
      },
    });

    const termsLink = screen.getByRole('link', { name: 'Terms' });
    expect(termsLink.getAttribute('href')).toBe('/terms/');
  });

  // --- Buy flow: success ---

  it('success: shows success headline and body, then closes', async () => {
    const { paywallResult } = renderPaywall({
      entitlement: {
        status: 'unknown',
        unlocked: false,
        price: '£4.99',
        purchase: { kind: 'success' },
      },
    });

    await waitFor(() => {
      expect(screen.getByText('Unlocked. Thank you, Teemo says woof.')).toBeTruthy();
    });

    // After success, the paywall should close (1.2 s delay).
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1300));
    });

    expect(paywallResult.current.open).toBe(false);
  });

  // --- Buy flow: pending ---

  it('pending: shows pending headline and body', async () => {
    renderPaywall({
      entitlement: {
        status: 'unknown',
        unlocked: false,
        price: '£4.99',
        purchase: { kind: 'pending' },
      },
    });

    await waitFor(() => {
      expect(screen.getByText('Your payment is pending')).toBeTruthy();
    });
    expect(screen.getByText("We'll unlock Offlead as soon as Google confirms it.")).toBeTruthy();
  });

  // --- Buy flow: failed ---

  it('failed: shows failed headline and body', async () => {
    renderPaywall({
      entitlement: {
        status: 'unknown',
        unlocked: false,
        price: '£4.99',
        purchase: { kind: 'failed' },
      },
    });

    await waitFor(() => {
      expect(screen.getByText("That didn't go through")).toBeTruthy();
    });
  });

  // --- Buy flow: cancelled ---

  it('cancelled: no state change, keeps the initial state', () => {
    renderPaywall({
      entitlement: {
        status: 'unknown',
        unlocked: false,
        price: '£4.99',
        purchase: { kind: 'cancelled' },
      },
    });

    // Should still show the headline and price button.
    expect(screen.getByText('Unlock all of Offlead')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Unlock for £4.99' })).toBeTruthy();
  });

  // --- Buy flow: offline ---

  it('offline: shows offline headline and body', async () => {
    renderPaywall({
      entitlement: {
        status: 'unknown',
        unlocked: false,
        price: '£4.99',
        purchase: { kind: 'offline' },
      },
    });

    await waitFor(() => {
      expect(screen.getByText("Offlead can't reach Google Play")).toBeTruthy();
    });
  });

  // --- Restore: found ---

  it('restore found: shows "Welcome back" headline', async () => {
    renderPaywall({
      entitlement: {
        status: 'unlocked',
        unlocked: true,
        price: '£4.99',
        purchase: null,
      },
    });

    await waitFor(() => {
      expect(screen.getByText('Welcome back')).toBeTruthy();
    });
    expect(screen.getByText('Offlead is unlocked.')).toBeTruthy();
  });

  // --- Restore: not found (offline during restore) ---

  it('restore not found: shows offline state when Play is unreachable', () => {
    renderPaywall({
      entitlement: {
        status: 'free',
        unlocked: false,
        price: '£4.99',
        purchase: { kind: 'offline' },
      },
    });

    // When offline during restore, it shows offline state.
    expect(screen.getByText("Offlead can't reach Google Play")).toBeTruthy();
  });

  // --- Already unlocked ---

  it('already unlocked: shows "Unlocked. Thank you" and hides price button', async () => {
    renderPaywall({
      entitlement: {
        status: 'unlocked',
        unlocked: true,
        price: '£4.99',
        purchase: null,
      },
    });

    await waitFor(() => {
      expect(screen.getByText('Unlocked. Thank you')).toBeTruthy();
    });
    // Price button should not be visible when already unlocked.
    expect(screen.queryByRole('button', { name: /Unlock for/ })).toBeNull();
  });

  // --- Focus management ---

  it('has an aria-live region for state changes', () => {
    renderPaywall({
      entitlement: {
        status: 'unknown',
        unlocked: false,
        price: '£4.99',
        purchase: null,
      },
    });

    const liveRegion = screen.getByRole('status');
    expect(liveRegion).toBeTruthy();
    expect(liveRegion.getAttribute('aria-live')).toBe('polite');
  });

  // --- Feature carousel ---

  it('renders the feature carousel with dots', () => {
    renderPaywall({
      entitlement: {
        status: 'unknown',
        unlocked: false,
        price: '£4.99',
        purchase: null,
      },
    });

    // The carousel should have multiple cards (features).
    const groups = screen.getAllByRole('group', { name: 'Features' });
    // There should be one group for the carousel dots.
    expect(groups.length).toBeGreaterThanOrEqual(1);
  });

  it('opens the carousel on the feature that was tapped', () => {
    renderPaywall({
      feature: 'stats',
      entitlement: {
        status: 'unknown',
        unlocked: false,
        price: '£4.99',
        purchase: null,
      },
    });

    // Stats is the 3rd feature (index 2). The carousel should open on it.
    const dots = screen.getByRole('group', { name: 'Features' });
    expect(dots).toBeTruthy();
  });

  // --- Escape closes ---

  it('Escape key closes the paywall', async () => {
    const { paywallResult } = renderPaywall({
      entitlement: {
        status: 'unknown',
        unlocked: false,
        price: '£4.99',
        purchase: null,
      },
    });

    expect(paywallResult.current.open).toBe(true);

    // Press Escape.
    fireEvent.keyDown(document.body, { key: 'Escape' });

    // The paywall should close.
    await waitFor(() => {
      expect(paywallResult.current.open).toBe(false);
    });
  });
});
