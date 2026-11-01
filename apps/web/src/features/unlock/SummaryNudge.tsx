/**
 * SummaryNudge: a small card that appears after walks 3, 10 and 25 when the
 * user has not yet unlocked (DESIGN.md §J5 item 5, SPEC decision 75).
 *
 * Decides ONCE per mount with a lazy useState initialiser (no effects that
 * set state). Uses the existing Presence component for enter/exit motion
 * (rise 8 px on spring-enter; reduced motion = fade only) and the existing
 * Button for controls.
 */
import { useEffect, useRef, useState } from 'react';
import { Presence } from '../../ui/motion/Presence';
import { Button } from '../../ui/Button';
import { useEntitlement } from '../../lib/entitlement/useEntitlement';
import { openPaywall } from './paywallStore';
import {
  nextStateOnShow,
  nextStateOnDismiss,
  readNudgeState,
  shouldShowNudge,
  writeNudgeState,
  type NudgeStorage,
} from './nudge';
import { unlockStrings as t } from './unlockStrings';

/** A storage object that wraps localStorage for the nudge state. */
function makeNudgeStorage(): NudgeStorage {
  try {
    const storage = window.localStorage;
    return {
      getItem(key: string): string | null {
        return storage.getItem(key);
      },
      setItem(key: string, value: string): void {
        storage.setItem(key, value);
      },
    };
  } catch {
    // Private mode or blocked storage: return a no-op storage.
    return {
      getItem(): string | null {
        return null;
      },
      setItem(): void {
        // no-op
      },
    };
  }
}

const nudgeStorage = makeNudgeStorage();

/**
 * When the card goes, its focused button goes with it and focus falls to the page. Give it to the
 * last control before the card instead, so keyboard and switch users stay where they were.
 */
function focusBefore(card: HTMLElement | null): void {
  const scope = card?.closest('main') ?? document.body;
  let previous: HTMLElement | null = null;
  for (const el of scope.querySelectorAll<HTMLElement>(
    'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])',
  )) {
    if (
      card &&
      !card.contains(el) &&
      card.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_PRECEDING
    ) {
      previous = el;
    }
  }
  previous?.focus({ preventScroll: true });
}

export interface SummaryNudgeProps {
  /** The number of walks the user has finished (the walk that just finished). */
  finishedWalks: number;
}

/**
 * A small card: "Like your walks? Unlock your full history and stats."
 * with a "See what's included" button that opens the paywall, and a quiet
 * dismiss button. Decides ONCE per mount with a lazy useState initialiser.
 */
export function SummaryNudge({ finishedWalks }: SummaryNudgeProps) {
  const { unlocked } = useEntitlement();

  // Decide ONCE per mount: lazy initialiser, no effects that set state.
  const [shouldShow] = useState(() => {
    const state = readNudgeState(nudgeStorage);
    return shouldShowNudge(finishedWalks, unlocked, Date.now(), state);
  });

  // Record the state update when the nudge is shown or dismissed.
  // Only runs when shouldShow changes (from false to true, or when the nudge is dismissed).
  // Uses a ref-callback pattern: the effect only writes to storage, never sets state.
  const shownRef = useRef(false);
  useEffect(() => {
    if (!shouldShow || shownRef.current) return;
    shownRef.current = true;
    const state = readNudgeState(nudgeStorage);
    const next = state.dismissals >= 2 ? state : nextStateOnShow(state, Date.now());
    writeNudgeState(nudgeStorage, next);
  }, [shouldShow]);

  const [dismissed, setDismissed] = useState(false);
  const card = useRef<HTMLDivElement>(null);

  function onDismiss(): void {
    focusBefore(card.current);
    const state = readNudgeState(nudgeStorage);
    const next = nextStateOnDismiss(state);
    writeNudgeState(nudgeStorage, next);
    setDismissed(true);
  }

  function onSeeIncluded(): void {
    // Record the showing (if not already shown) before opening the paywall.
    if (!shownRef.current) {
      const state = readNudgeState(nudgeStorage);
      const next = state.dismissals >= 2 ? state : nextStateOnShow(state, Date.now());
      writeNudgeState(nudgeStorage, next);
      shownRef.current = true;
    }
    openPaywall('history');
  }

  return (
    <Presence show={shouldShow && !dismissed} index={0} as="div">
      <div
        ref={card}
        data-testid="summary-nudge"
        className="flex flex-col gap-space-3 rounded-lg border border-border-subtle bg-surface p-space-4"
      >
        <p className="m-0 text-body text-text">{t.nudgeText}</p>
        <div className="flex items-center gap-space-2">
          <Button variant="primary" onPress={onSeeIncluded}>
            {t.nudgeCta}
          </Button>
          <Button variant="quiet" onPress={onDismiss} aria-label={t.nudgeDismiss}>
            {t.nudgeDismiss}
          </Button>
        </div>
      </div>
    </Presence>
  );
}
