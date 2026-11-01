import { SlidersHorizontal } from '@phosphor-icons/react/dist/csr/SlidersHorizontal';
import { LOOP_MODES, type LoopMode } from '@offlead/core';
import { useEffect, useId, useRef, useState } from 'react';
import { Chip } from '../../ui/Chip';
import { cx, focusRing } from '../../ui/cx';
import { isLocked } from '../../lib/entitlement/limits';
import { LockChip } from '../../features/unlock/LockChip';
import { openPaywall } from '../../features/unlock/paywallStore';
import { unlockStrings } from '../../features/unlock/unlockStrings';
import { GrowPanel } from './GrowPanel';
import { loopStrings } from './loopStrings';

export interface LoopModesControlProps {
  modes: readonly LoopMode[];
  onChange: (modes: LoopMode[]) => void;
  className?: string;
  /** Whether the user has Offlead unlocked (SPEC decision 75). */
  unlocked?: boolean;
}

/**
 * The loop options (T39) as a map control beside Back: a 48 px button (with how many are on)
 * that opens the four toggle chips in a small panel over the map. On the map, not in the sheet,
 * so the half sheet keeps its height: the loop's strip of map, its framing at 130% text and the
 * pins' zoom stay as they were. Each press is a new load with the options as flags (never a
 * position, decision 67). Pressing the button again, Escape or anywhere else closes the panel.
 */
export function LoopModesControl({
  modes,
  onChange,
  className,
  unlocked = true,
}: LoopModesControlProps) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const optionsLocked = isLocked('loop-options', unlocked);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const on = modes.length;
  return (
    <div
      ref={root}
      data-testid="loop-modes-control"
      className={className ?? 'relative'}
      // Tabbing on past the panel closes it: open, it covers the sheet's handle and dots, and
      // focus must never go under it (WCAG 2.4.11; A1).
      onBlur={(event) => {
        const next = event.relatedTarget as Node | null;
        if (open && next && !root.current?.contains(next)) setOpen(false);
      }}
    >
      <button
        ref={button}
        type="button"
        aria-label={loopStrings.modesToggle(on)}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        data-testid="loop-modes-toggle"
        onClick={() => setOpen((o) => !o)}
        className={cx(
          'relative flex size-touch cursor-pointer items-center justify-center rounded-pill',
          on > 0 ? 'bg-primary text-on-primary' : 'bg-bg text-text hover:bg-surface',
          'ol-press',
          focusRing,
        )}
      >
        <SlidersHorizontal size={24} weight="regular" aria-hidden />
        {on > 0 && (
          <span
            aria-hidden="true"
            className="absolute -right-space-1 -top-space-1 flex min-w-[1.25rem] items-center justify-center rounded-pill bg-bg px-[0.3125rem] font-body text-[0.75rem] leading-[1.125rem] font-bold text-primary tabular-nums shadow-sheet"
          >
            {on}
          </span>
        )}
      </button>
      <GrowPanel
        open={open}
        // The panel grows from the middle of its button, which sits above its left end.
        origin="calc(56px + var(--ol-touch) / 2) calc(-1 * (var(--ol-space-2) + var(--ol-touch) / 2))"
        id={panelId}
        role="group"
        aria-label={loopStrings.modes.label}
        data-testid="loop-modes"
        className={cx(
          'absolute -left-[56px] top-full mt-space-2 flex w-[min(22rem,calc(100vw-var(--ol-space-5)))] flex-wrap gap-space-2',
          'max-h-[calc(100dvh-var(--ol-inset-top)-160px)] overflow-y-auto',
          'rounded-md bg-bg p-space-3 shadow-sheet',
        )}
      >
        <div className="flex w-full items-center justify-between gap-space-2">
          <p className="m-0 w-full text-small text-text-muted">{loopStrings.modesIntro}</p>
          {optionsLocked && <LockChip feature="loop-options" />}
        </div>
        {LOOP_MODES.map((mode) => (
          <Chip
            key={mode}
            // A label that wraps at large text grows the chip instead of spilling out of it.
            className="h-auto! min-h-chip py-space-1 text-center"
            data-testid={`loop-mode-${mode}`}
            // Locked: it opens the paywall instead of toggling, so its name says so.
            aria-label={
              optionsLocked ? unlockStrings.chipAriaName(loopStrings.modes[mode]) : undefined
            }
            // Each option toggles on its own: a tick pops in as it turns on (DESIGN.md §5, M4).
            tick
            isSelected={modes.includes(mode)}
            onChange={(pressed) => {
              if (optionsLocked) {
                if (pressed) {
                  openPaywall('loop-options');
                }
                return;
              }
              onChange(pressed ? [...modes, mode] : modes.filter((m) => m !== mode));
            }}
          >
            {loopStrings.modes[mode]}
          </Chip>
        ))}
      </GrowPanel>
    </div>
  );
}
