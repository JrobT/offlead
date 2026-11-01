// The free tier on the loops screens: badges and pins, loop options, send-a-loop link. Each lock
// shows its chip, hides or blocks what is locked, and a tap opens the paywall for that feature.
import { cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LONDON_QUERY, makeLoops } from '../loops/fixtures';
import { LoopCard } from '../loops/LoopCard';
import { LoopModesControl } from '../loops/LoopModesControl';
import { SendLoop } from '../share/SendLoop';
import { closePaywall, usePaywall } from './paywallStore';

vi.mock(
  '../../lib/entitlement/useEntitlement',
  async () => (await import('./freeTierMock')).freeEntitlementModule,
);

const [loop] = makeLoops(LONDON_QUERY);
const paywall = () => renderHook(() => usePaywall()).result;

beforeEach(closePaywall);
afterEach(() => {
  cleanup();
  closePaywall();
  vi.unstubAllGlobals();
});

describe('free tier: off-lead badges and dog-spot pins', () => {
  it('replaces the off-lead verdict and pin badges with one lock chip, and says nothing about pins', () => {
    render(<LoopCard loop={loop!} units="km" position={1} count={3} unlocked={false} />);
    const chip = screen.getByRole('button', {
      name: 'Off-lead badges, locked. Opens Offlead Unlock.',
    });
    expect(screen.queryByTestId('loop-no-pins')).toBeNull();
    expect(screen.getByTestId('loop-card').textContent).toContain('green');
    const state = paywall();
    fireEvent.click(chip);
    expect(state.current.feature).toBe('offlead-badges');
  });

  it('shows the verdict and no chip when unlocked', () => {
    render(<LoopCard loop={loop!} units="km" position={1} count={3} unlocked />);
    expect(screen.queryByTestId('lock-chip')).toBeNull();
  });
});

describe('free tier: loop options', () => {
  function open(onChange = vi.fn()) {
    render(<LoopModesControl modes={[]} onChange={onChange} unlocked={false} />);
    fireEvent.click(screen.getByTestId('loop-modes-toggle'));
    return onChange;
  }

  it('shows a lock chip in the panel', () => {
    open();
    expect(
      screen.getByRole('button', { name: 'Loop options, locked. Opens Offlead Unlock.' }),
    ).toBeTruthy();
  });

  it('opens the paywall on an option and does not turn it on', () => {
    const onChange = open();
    const state = paywall();
    // A locked option is named as locked, so a screen reader hears it before the tap.
    expect(screen.queryByRole('button', { name: 'Well-lit' })).toBeNull();
    fireEvent.click(
      screen.getByRole('button', { name: 'Well-lit, locked. Opens Offlead Unlock.' }),
    );
    expect(state.current.open).toBe(true);
    expect(state.current.feature).toBe('loop-options');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('does not turn on every option, one by one', () => {
    const onChange = open();
    for (const name of ['Well-lit', 'Paved']) {
      fireEvent.click(screen.getByRole('button', { name: new RegExp(name) }));
    }
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('free tier: send a loop in a link', () => {
  it('opens the paywall, not the send dialog, and shares nothing', () => {
    const share = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { ...navigator, share });
    render(<SendLoop loop={loop!} units="km" />);
    expect(
      screen.getByRole('button', { name: 'Loop links, locked. Opens Offlead Unlock.' }),
    ).toBeTruthy();
    const state = paywall();
    fireEvent.click(screen.getByTestId('send-loop'));
    expect(state.current.feature).toBe('loop-link');
    expect(screen.queryByTestId('send-loop-panel')).toBeNull();
    expect(share).not.toHaveBeenCalled();
  });
});
