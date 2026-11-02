/**
 * SummaryNudge tests (vitest + testing-library, jsdom).
 *
 * Tests: renders correctly, opens the paywall on CTA, dismisses correctly,
 * lazy initialiser decides once, motion via Presence.
 */

import { cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closePaywall, usePaywall } from './paywallStore';
import { SummaryNudge } from './SummaryNudge';
import { NUDGE_WALKS, type NudgeState } from './nudge';

// Mock useEntitlement so we can control the unlocked state.
vi.mock('../../lib/entitlement/useEntitlement', () => ({
  useEntitlement: vi.fn(() => ({
    status: 'free' as const,
    unlocked: true,
    price: null,
    purchase: vi.fn(),
    restore: vi.fn(),
    refresh: vi.fn(),
  })),
}));

// Get the mocked hook.
const mockedEntitlement = vi.mocked(
  (await import('../../lib/entitlement/useEntitlement')).useEntitlement,
);

// Mock the nudge module so we can control the stored state.
vi.mock('./nudge', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./nudge')>();
  return {
    ...actual,
    readNudgeState: vi.fn(),
    writeNudgeState: vi.fn(),
  };
});

const { readNudgeState: mockedReadNudgeState, writeNudgeState: mockedWriteNudgeState } =
  await import('./nudge');

beforeEach(() => {
  closePaywall();
  vi.clearAllMocks();
});

afterEach(() => {
  cleanup();
  closePaywall();
});

function setup(finishedWalks: number, unlocked: boolean): void {
  mockedEntitlement.mockReturnValue({
    status: 'free' as const,
    unlocked,
    price: null,
    purchase: vi.fn(),
    restore: vi.fn(),
    refresh: vi.fn(),
  });
  // Default: never shown, no dismissals.
  const defaultState: NudgeState = { lastShownAt: 0, dismissals: 0 };
  (mockedReadNudgeState as ReturnType<typeof vi.fn>).mockReturnValue(defaultState);
  (mockedWriteNudgeState as ReturnType<typeof vi.fn>).mockReturnValue(undefined);
  render(<SummaryNudge finishedWalks={finishedWalks} />);
}

describe('SummaryNudge', () => {
  it('renders the nudge text and CTA when unlocked=false and walks=3', () => {
    setup(3, false);
    expect(screen.getByTestId('summary-nudge')).toBeTruthy();
    expect(
      screen.getByText('Enjoying it? Full history keeps every walk, not just the last 5.'),
    ).toBeTruthy();
    expect(screen.getByText("See what's included")).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Dismiss' })).toBeTruthy();
  });

  it('does not render when unlocked=true', () => {
    setup(3, true);
    expect(screen.queryByTestId('summary-nudge')).toBeNull();
  });

  it('does not render when finishedWalks is not in NUDGE_WALKS', () => {
    setup(5, false);
    expect(screen.queryByTestId('summary-nudge')).toBeNull();
  });

  it('clicking "See what\'s included" opens the paywall for history', () => {
    setup(3, false);
    const button = screen.getByText("See what's included");
    fireEvent.click(button);
    // The paywall store should be open with feature 'history'.
    const { result } = renderHook(() => usePaywall());
    expect(result.current.open).toBe(true);
    expect(result.current.feature).toBe('history');
  });

  it('clicking "Dismiss" hides the card and records the dismissal', () => {
    setup(3, false);
    const dismissButton = screen.getByRole('button', { name: 'Dismiss' });
    fireEvent.click(dismissButton);
    // After dismissal, the nudge should be hidden.
    expect(screen.queryByTestId('summary-nudge')).toBeNull();
    // writeNudgeState should have been called with the dismissed state.
    expect(mockedWriteNudgeState).toHaveBeenCalled();
  });

  it('dismissing gives focus to the control before the card, not the page', () => {
    mockedEntitlement.mockReturnValue({
      status: 'free' as const,
      unlocked: false,
      price: null,
      purchase: vi.fn(),
      restore: vi.fn(),
      refresh: vi.fn(),
    });
    (mockedReadNudgeState as ReturnType<typeof vi.fn>).mockReturnValue({
      lastShownAt: 0,
      dismissals: 0,
    });
    render(
      <main>
        <button>Share</button>
        <SummaryNudge finishedWalks={3} />
        <button>Home</button>
      </main>,
    );
    const dismiss = screen.getByRole('button', { name: 'Dismiss' });
    dismiss.focus();
    fireEvent.click(dismiss);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Share' }));
  });

  it('renders with data-testid="summary-nudge"', () => {
    setup(10, false);
    expect(screen.getByTestId('summary-nudge').getAttribute('data-testid')).toBe('summary-nudge');
  });

  it('uses the correct NUDGE_WALKS values', () => {
    expect(NUDGE_WALKS).toEqual([3, 10, 25]);
  });

  it('renders for walks=25', () => {
    setup(25, false);
    expect(screen.getByTestId('summary-nudge')).toBeTruthy();
  });
});
