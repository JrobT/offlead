import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PurchaseResult, RestoreResult } from '../../lib/entitlement/types';
import { PaywallSheet } from './PaywallSheet';
import { SettingsUnlockRow } from './SettingsUnlockRow';
import { closePaywall, openPaywall } from './paywallStore';
import { unlockStrings as t } from './unlockStrings';

const hook = vi.hoisted(() => ({
  value: {
    status: 'free' as 'free' | 'unlocked' | 'unknown',
    unlocked: false,
    price: '£4.99' as string | null,
    purchase: (): Promise<PurchaseResult> => Promise.resolve({ kind: 'success' }),
    restore: (): Promise<RestoreResult> => Promise.resolve({ kind: 'found' }),
    refresh: (): Promise<void> => Promise.resolve(),
  },
}));
vi.mock('../../lib/entitlement/useEntitlement', () => ({ useEntitlement: () => hook.value }));

beforeEach(() => {
  hook.value.status = 'free';
  hook.value.unlocked = false;
  hook.value.price = '£4.99';
  hook.value.purchase = () => Promise.resolve({ kind: 'success' });
  hook.value.restore = () => Promise.resolve({ kind: 'found' });
});
afterEach(() => {
  act(() => closePaywall());
  cleanup();
  vi.useRealTimers();
});

describe('comesWith', () => {
  it('agrees with each feature name: "comes" for the two singular ones, "come" for the rest', () => {
    const lines = Object.values(t.featureNames).map((name) => t.comesWith(name));
    expect(lines).toEqual([
      'Off-lead spots come with Offlead Unlock.',
      'Loop options come with Offlead Unlock.',
      'Share cards come with Offlead Unlock.',
      'Full history comes with Offlead Unlock.',
      'Stats come with Offlead Unlock.',
      'Unlimited places come with Offlead Unlock.',
      'GPX export comes with Offlead Unlock.',
      'Loop links come with Offlead Unlock.',
    ]);
  });
});

describe('PaywallSheet', () => {
  it('shows the headline, price and Terms link once opened', async () => {
    render(<PaywallSheet />);
    expect(screen.queryByText(t.headline)).toBeNull();
    act(() => openPaywall('stats'));
    expect(await screen.findByText(t.headline)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Unlock for £4.99' })).toBeTruthy();
    expect(screen.getByRole('link', { name: t.terms }).getAttribute('href')).toBe('/terms/');
  });

  it('says just "Unlock" while the price is unknown', async () => {
    hook.value.price = null;
    render(<PaywallSheet />);
    act(() => openPaywall('gpx'));
    expect(await screen.findByRole('button', { name: 'Unlock' })).toBeTruthy();
  });

  it('a successful purchase says so in the status region and stays until Done', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<PaywallSheet />);
    act(() => openPaywall('history'));
    fireEvent.click(await screen.findByRole('button', { name: 'Unlock for £4.99' }));
    expect(await screen.findByText(t.successHeadline)).toBeTruthy();
    // No auto-close: a screen reader needs time for the message.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(screen.getByText(t.headline)).toBeTruthy();
    // Focus moves from the buy button (which goes) to the status line.
    expect(document.activeElement).toBe(screen.getByRole('status'));
    fireEvent.click(screen.getByRole('button', { name: t.done }));
    expect(screen.queryByText(t.headline)).toBeNull();
  });

  it('a busy buy button stays focusable and ignores presses', async () => {
    const purchase = vi.fn(() => new Promise<PurchaseResult>(() => {}));
    hook.value.purchase = purchase;
    render(<PaywallSheet />);
    act(() => openPaywall('history'));
    const buy = await screen.findByRole('button', { name: 'Unlock for £4.99' });
    buy.focus();
    fireEvent.click(buy);
    const busy = await screen.findByRole('button', { name: t.purchasing });
    expect(busy.getAttribute('aria-disabled')).toBe('true');
    expect(busy.hasAttribute('disabled')).toBe(false);
    expect(document.activeElement).toBe(busy);
    fireEvent.click(busy);
    expect(purchase).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['failed', t.failedHeadline],
    ['offline', t.offlineHeadline],
    ['pending', t.pendingHeadline],
  ] as const)('a %s purchase shows its message and keeps the sheet open', async (kind, text) => {
    hook.value.purchase = () => Promise.resolve({ kind });
    render(<PaywallSheet />);
    act(() => openPaywall('places'));
    fireEvent.click(await screen.findByRole('button', { name: 'Unlock for £4.99' }));
    const status = await screen.findByRole('status');
    expect(within(status).getByText(new RegExp(text))).toBeTruthy();
    expect(screen.getByText(t.headline)).toBeTruthy();
  });

  it('a cancelled purchase says nothing', async () => {
    hook.value.purchase = () => Promise.resolve({ kind: 'cancelled' });
    render(<PaywallSheet />);
    act(() => openPaywall('places'));
    fireEvent.click(await screen.findByRole('button', { name: 'Unlock for £4.99' }));
    expect((await screen.findByRole('status')).textContent).toBe('');
  });

  it('restore not found says so', async () => {
    hook.value.restore = () => Promise.resolve({ kind: 'not-found' });
    render(<PaywallSheet />);
    act(() => openPaywall('loop-link'));
    fireEvent.click(await screen.findByRole('button', { name: t.restore }));
    expect((await screen.findByRole('status')).textContent).toContain(t.restoreNotFoundHeadline);
  });

  it('restore found says "Welcome back" once, not also "Unlocked. Thank you."', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<PaywallSheet />);
    act(() => openPaywall('stats'));
    fireEvent.click(await screen.findByRole('button', { name: t.restore }));
    expect((await screen.findByRole('status')).textContent).toContain(t.restoreFoundHeadline);
    // The hook flips to unlocked as the restore lands.
    hook.value.unlocked = true;
    hook.value.status = 'unlocked';
    fireEvent.click(screen.getByRole('button', { name: t.restore }));
    await screen.findByRole('status');
    expect(screen.queryByText(`${t.alreadyUnlockedHeadline}.`)).toBeNull();
  });

  it('the feature row scrolls, so the keyboard can reach it, and the dialog is named', async () => {
    render(<PaywallSheet />);
    act(() => openPaywall('stats'));
    const dialog = await screen.findByRole('dialog', { name: t.sheetLabel });
    const row = within(dialog).getByRole('list', { name: t.carouselLabel });
    expect(row.tabIndex).toBe(0);
    // The shared keyboard focus ring (DESIGN.md), not the browser default.
    expect(row.className).toContain('focusring:outline-accent');
    expect(within(dialog).getByRole('heading', { name: t.headline })).toBeTruthy();
  });

  it('Not now closes it, and an unlocked account sees no price button', async () => {
    render(<PaywallSheet />);
    act(() => openPaywall('stats'));
    fireEvent.click(await screen.findByRole('button', { name: t.notNow }));
    expect(screen.queryByText(t.headline)).toBeNull();
    hook.value.status = 'unlocked';
    hook.value.unlocked = true;
    act(() => openPaywall('stats'));
    await screen.findByText(t.headline);
    expect(screen.queryByRole('button', { name: /Unlock for/ })).toBeNull();
  });

  it('shows the comesWith line when a feature is open', async () => {
    render(<PaywallSheet />);
    act(() => openPaywall('gpx'));
    const dialog = await screen.findByRole('dialog', { name: t.sheetLabel });
    expect(within(dialog).getByText('GPX export comes with Offlead Unlock.')).toBeTruthy();
  });
});

describe('SettingsUnlockRow', () => {
  it('locked: shows the price and opens the paywall', async () => {
    render(
      <>
        <SettingsUnlockRow />
        <PaywallSheet />
      </>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Offlead Unlock: £4.99' }));
    expect(await screen.findByText(t.headline)).toBeTruthy();
  });

  it('unlocked: says thank you; Restore purchase reports the result', async () => {
    hook.value.unlocked = true;
    render(<SettingsUnlockRow />);
    expect(screen.getByText(`${t.alreadyUnlockedHeadline}.`)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: t.restore }));
    expect((await screen.findByRole('status')).textContent).toContain(t.restoreFoundHeadline);
    // One message, not this and "Unlocked. Thank you." together.
    expect(screen.queryByText(`${t.alreadyUnlockedHeadline}.`)).toBeNull();
  });
});
