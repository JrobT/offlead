// The off-route nudge (SPEC §8 F5, plan T13): a calm "Back this way" arrow
// after 10 s more than 40 m off, and after 60 s the offer "Find a way home from
// here", which then loads, shows the way home (the map line swap is T12's) or
// fails with a retry. T12 owns the detector and renders this with its updates.
//
// Calm, not alarming: no red, no shaking, one gentle haptic and one polite
// screen-reader announcement per off-route episode (an episode ends when the
// detector says `on` again). Motion is transform and opacity only, so
// `MotionConfig reducedMotion="user"` turns it into plain crossfades.
import { Compass, NavigationArrow } from '@phosphor-icons/react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import type { OffRouteUpdate, Position } from '@offlead/core';
import { haptic } from '../../lib/platform/haptics';
import { Button } from '../../ui/Button';
import { compassWord, formatDistance, offRouteStrings as s } from './offRouteStrings';

export type WayHomeState =
  | { status: 'idle' }
  | { status: 'loading' }
  /** The way home now replaces the remaining loop on the map. */
  | { status: 'active'; coordinates: Position[]; distanceMeters: number }
  | { status: 'error' };

export interface OffRouteNudgeProps {
  /** The detector's latest update; null before the first fix. */
  update: OffRouteUpdate | null;
  /** True from the detector's `offerWayHome` event until back on route or dismissed. */
  offerWayHome: boolean;
  wayHome: WayHomeState;
  onFindWayHome: () => void;
  onDismiss: () => void;
}

/**
 * Keeps an angle continuous (350 then 10 turns 20 degrees, not 340 back), so
 * the arrow takes the short way round.
 */
function useContinuousAngle(deg: number | undefined): number {
  const [acc, setAcc] = useState({ shown: 0, raw: 0 });
  if (deg !== undefined && deg !== acc.raw) {
    const delta = ((((deg - acc.raw) % 360) + 540) % 360) - 180;
    setAcc({ shown: acc.shown + delta, raw: deg });
  }
  return acc.shown;
}

type Phase = 'none' | 'off' | 'offer' | 'loading' | 'active' | 'error';

/**
 * What the live region says. Each phase is spoken once as it starts, and an episode (from going
 * off route until back on it) says "you are off the route" only once: the offer that follows
 * speaks just the offer (or both, if the nudge was skipped by a gap in fixes), so nothing is
 * repeated and the way-home offer is no longer silent. A failed lookup says nothing here: its
 * card is a `role="alert"`.
 */
function useSpoken(phase: Phase, distanceMeters: number): string {
  const [state, setState] = useState({ phase: 'none' as Phase, text: '', episode: false });
  if (phase !== state.phase) {
    let text = '';
    let episode = true;
    switch (phase) {
      case 'none':
        episode = false;
        break;
      case 'off':
        text = state.episode ? '' : s.announce;
        break;
      case 'offer':
        text = state.episode ? s.announceOffer : `${s.announce} ${s.announceOffer}`;
        break;
      case 'loading':
        text = s.loading;
        break;
      case 'active':
        text = `${s.activeTitle}. ${s.activeBody(formatDistance(distanceMeters))}`;
        break;
      case 'error':
        break;
    }
    setState({ phase, text, episode });
    return text;
  }
  return state.text;
}

/** True when the nudge shows a card (the walking screen then holds back lesser notices). */
export function nudgeVisible({
  update,
  offerWayHome,
  wayHome,
}: Pick<OffRouteNudgeProps, 'update' | 'offerWayHome' | 'wayHome'>): boolean {
  return (
    update?.status === 'off' ||
    update?.status === 'farOff' ||
    offerWayHome ||
    wayHome.status !== 'idle'
  );
}

export function OffRouteNudge({
  update,
  offerWayHome,
  wayHome,
  onFindWayHome,
  onDismiss,
}: OffRouteNudgeProps) {
  // `off` stays true for the whole episode: the detector goes off -> farOff -> on.
  const off = update?.status === 'off' || update?.status === 'farOff';

  // One haptic per episode: on the nudge, or on the offer if the nudge was
  // skipped (a gap in fixes). The ref also keeps StrictMode from buzzing twice.
  const buzzed = useRef(false);
  const handled = useRef<OffRouteUpdate | null>(null);
  useEffect(() => {
    if (!off) buzzed.current = false;
    if (!update || handled.current === update) return;
    handled.current = update;
    if ((update.event === 'nudge' || update.event === 'offerWayHome') && !buzzed.current) {
      buzzed.current = true;
      void haptic(update.event === 'nudge' ? 'nudge' : 'offer');
    }
  }, [update, off]);

  // The arrow points at the nearest point of the route, `bearingDeg` clockwise
  // from NORTH. The walking map is north-up; if it ever rotates with the
  // walker's heading, subtract the map bearing from this before rendering.
  const bearing = off ? update?.bearingDeg : undefined;
  const angle = useContinuousAngle(bearing);

  const showWayHome = wayHome.status !== 'idle';
  const showOffer = offerWayHome && wayHome.status === 'idle';
  const visible = off || offerWayHome || showWayHome;

  const spoken = useSpoken(
    wayHome.status === 'loading'
      ? 'loading'
      : wayHome.status === 'active'
        ? 'active'
        : wayHome.status === 'error'
          ? 'error'
          : showOffer
            ? 'offer'
            : off
              ? 'off'
              : 'none',
    wayHome.status === 'active' ? wayHome.distanceMeters : 0,
  );

  return (
    <>
      {/* The one place this card speaks from. It is mounted before it has anything to say (a
          region that appears already full is often not announced), and every message of the
          episode is written into it: off route, the offer, looking, the way home. A failed
          lookup is the card's own `role="alert"`. */}
      <div role="status" className="sr-only" data-testid="off-route-live">
        {spoken}
      </div>
      <AnimatePresence>
        {visible && (
          <motion.section
            key="nudge"
            aria-label={s.regionLabel}
            data-testid="off-route-nudge"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2, ease: 'easeOut' }}
            className="flex flex-col gap-space-3 rounded-lg border border-border-subtle bg-bg p-space-4 text-text shadow-sheet"
          >
            {wayHome.status === 'active' ? (
              <Active distanceMeters={wayHome.distanceMeters} onDismiss={onDismiss} />
            ) : (
              <>
                {off && (
                  <div className="flex items-center gap-space-3">
                    <Arrow angle={angle} hasBearing={bearing !== undefined} bearing={bearing} />
                    <div className="min-w-0">
                      <h2 className="font-display text-subtitle">{s.title}</h2>
                      {update && update.distanceM > 0 && Number.isFinite(update.distanceM) && (
                        <p className="text-small text-text-muted">
                          {s.away(formatDistance(update.distanceM))}
                        </p>
                      )}
                    </div>
                  </div>
                )}
                {showOffer && (
                  <div className="flex flex-col gap-space-2">
                    {!off && <h2 className="font-display text-subtitle">{s.offerTitle}</h2>}
                    <p className="text-small text-text-muted">{s.offerBody}</p>
                    <div className="flex flex-wrap items-center gap-space-2">
                      <Button variant="secondary" onPress={onFindWayHome}>
                        {s.offerAction}
                      </Button>
                      <Button variant="quiet" onPress={onDismiss}>
                        {s.notNow}
                      </Button>
                    </div>
                  </div>
                )}
                {wayHome.status === 'loading' && (
                  <div className="flex items-center gap-space-3">
                    <Button variant="secondary" isLoading isDisabled>
                      {s.loading}
                    </Button>
                    <p className="text-small text-text-muted">{s.loading}</p>
                  </div>
                )}
                {wayHome.status === 'error' && (
                  <div className="flex flex-col gap-space-2">
                    <p className="text-body" role="alert">
                      {s.error}
                    </p>
                    <div className="flex flex-wrap items-center gap-space-2">
                      <Button variant="secondary" onPress={onFindWayHome}>
                        {s.retry}
                      </Button>
                      <Button variant="quiet" onPress={onDismiss}>
                        {s.notNow}
                      </Button>
                    </div>
                  </div>
                )}
              </>
            )}
          </motion.section>
        )}
      </AnimatePresence>
    </>
  );
}

function Arrow({
  angle,
  bearing,
  hasBearing,
}: {
  angle: number;
  bearing: number | undefined;
  hasBearing: boolean;
}) {
  if (!hasBearing || bearing === undefined) {
    return (
      <span className="flex size-control shrink-0 items-center justify-center rounded-pill bg-primary-soft text-primary">
        <Compass size={28} aria-hidden="true" />
      </span>
    );
  }
  return (
    <span
      role="img"
      aria-label={s.arrowLabel(compassWord(bearing))}
      data-testid="off-route-arrow"
      data-bearing={Math.round(bearing)}
      className="flex size-control shrink-0 items-center justify-center rounded-pill bg-primary-soft text-primary"
    >
      <motion.span
        aria-hidden="true"
        className="flex"
        initial={false}
        animate={{ rotate: angle }}
        transition={{ type: 'spring', stiffness: 120, damping: 18 }}
      >
        {/* NavigationArrow points up-left (north-west); turn it to point at north. */}
        <NavigationArrow size={28} weight="fill" style={{ rotate: '45deg' }} />
      </motion.span>
    </span>
  );
}

function Active({ distanceMeters, onDismiss }: { distanceMeters: number; onDismiss: () => void }) {
  return (
    <div className="flex flex-col gap-space-2">
      <h2 className="font-display text-subtitle">{s.activeTitle}</h2>
      <p className="text-small text-text-muted">{s.activeBody(formatDistance(distanceMeters))}</p>
      <div>
        <Button variant="quiet" onPress={onDismiss}>
          {s.activeAction}
        </Button>
      </div>
    </div>
  );
}
