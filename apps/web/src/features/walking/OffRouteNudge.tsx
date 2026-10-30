// The off-route nudge (SPEC §8 F5, plan T13): a calm "Back this way" arrow
// after 10 s more than 40 m off, and after 60 s the offer "Find a way home from
// here", which shows the way home at once (worked out on the phone, decision 67;
// the map line swap is T12's). T12 owns the detector and renders this with its
// updates.
//
// Calm, not alarming: no red, no shaking, one gentle haptic and one polite
// screen-reader announcement per off-route episode (an episode ends when the
// detector says `on` again). Motion is transform and opacity only, so
// `MotionConfig reducedMotion="user"` turns it into plain crossfades.
import { Compass, NavigationArrow } from '@phosphor-icons/react';
import { AnimatePresence, motion, useIsPresent } from 'motion/react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { OffRouteUpdate, Position, Units } from '@offlead/core';
import { haptic } from '../../lib/platform/haptics';
import { Button } from '../../ui/Button';
import {
  compassWord,
  formatDistance,
  formatMinutes,
  offRouteStrings as s,
} from './offRouteStrings';

export type WayHomeState =
  | { status: 'idle' }
  /** The way home now replaces the remaining loop on the map. */
  | {
      status: 'active';
      coordinates: Position[];
      distanceMeters: number;
      durationSeconds: number;
      /** Straight legs across unknown ground (far from the loop); 0 without one. */
      straightMeters: number;
    };

export interface OffRouteNudgeProps {
  /** The detector's latest update; null before the first fix. */
  update: OffRouteUpdate | null;
  /** True from the detector's `offerWayHome` event until back on route or dismissed. */
  offerWayHome: boolean;
  wayHome: WayHomeState;
  onFindWayHome: () => void;
  onDismiss: () => void;
  /**
   * A free walk: the way home is the walker's own track, and the walking panel's "Way home"
   * button shows and hides it, so the card only says what it is.
   */
  freeWalk?: boolean;
  /** The walker's distance units: the card shows metres and kilometres, or miles. */
  units?: Units;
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

type Phase = 'none' | 'off' | 'offer' | 'active';

/**
 * What the live region says. Each phase is spoken once as it starts, and an episode (from going
 * off route until back on it) says "you are off the route" only once: the offer that follows
 * speaks just the offer (or both, if the nudge was skipped by a gap in fixes), so nothing is
 * repeated and the way-home offer is no longer silent.
 */
function useSpoken(phase: Phase, active: string): string {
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
      case 'active':
        text = `${s.activeTitle}. ${active}`;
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
  freeWalk = false,
  units = 'km',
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

  const activeText =
    wayHome.status === 'active' ? activeLines(wayHome, freeWalk, units).join(' ') : '';
  const spoken = useSpoken(
    wayHome.status === 'active' ? 'active' : showOffer ? 'offer' : off ? 'off' : 'none',
    activeText,
  );

  return (
    <>
      {/* The one place this card speaks from. It is mounted before it has anything to say (a
          region that appears already full is often not announced), and every message of the
          episode is written into it: off route, the offer, the way home. */}
      <div role="status" className="sr-only" data-testid="off-route-live">
        {spoken}
      </div>
      <AnimatePresence>
        {visible && (
          <NudgeCard key="nudge">
            {wayHome.status === 'active' ? (
              <Active
                wayHome={wayHome}
                onDismiss={freeWalk ? undefined : onDismiss}
                freeWalk={freeWalk}
                units={units}
              />
            ) : (
              <>
                {off && (
                  <div className="flex items-center gap-space-3">
                    <Arrow angle={angle} hasBearing={bearing !== undefined} bearing={bearing} />
                    <div className="min-w-0">
                      <h2 data-focus-fallback className="font-display text-subtitle">
                        {s.title}
                      </h2>
                      {update && update.distanceM > 0 && Number.isFinite(update.distanceM) && (
                        <p className="text-small text-text-muted">
                          {s.away(formatDistance(update.distanceM, units))}
                        </p>
                      )}
                    </div>
                  </div>
                )}
                {showOffer && (
                  <div className="flex flex-col gap-space-2">
                    {!off && (
                      <h2 data-focus-fallback className="font-display text-subtitle">
                        {s.offerTitle}
                      </h2>
                    )}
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
              </>
            )}
          </NudgeCard>
        )}
      </AnimatePresence>
    </>
  );
}

/**
 * The card, fading in and out. While it fades out it is `inert`: a leaving copy is never read or
 * focused (A1), and a button in it that had focus hands it on (ActiveWalk's `useFocusRescue`).
 */
function NudgeCard({ children }: { children: ReactNode }) {
  const present = useIsPresent();
  return (
    <motion.section
      aria-label={s.regionLabel}
      data-testid="off-route-nudge"
      inert={!present || undefined}
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.2, ease: 'easeOut' }}
      className="flex flex-col gap-space-3 rounded-lg border border-border-subtle bg-bg p-space-4 text-text shadow-sheet"
    >
      {children}
    </motion.section>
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

type ActiveWayHome = Extract<WayHomeState, { status: 'active' }>;

/**
 * The card's lines: on a free walk, that it is their own way back; how far and how long; and a
 * warning when part of it is a straight line.
 */
function activeLines(way: ActiveWayHome, freeWalk = false, units: Units = 'km'): string[] {
  const lines = [
    ...(freeWalk ? [s.activeTrack] : []),
    s.activeBody(formatDistance(way.distanceMeters, units), formatMinutes(way.durationSeconds)),
  ];
  if (way.straightMeters > 0) {
    lines.push(s.activeStraight(formatDistance(way.straightMeters, units)));
  }
  return lines;
}

function Active({
  wayHome,
  onDismiss,
  freeWalk,
  units,
}: {
  wayHome: ActiveWayHome;
  units: Units;
  /** "Back to the loop"; none on a free walk, whose panel button hides the way. */
  onDismiss: (() => void) | undefined;
  freeWalk: boolean;
}) {
  return (
    <div className="flex flex-col gap-space-2" data-testid="way-home-card">
      <h2 data-focus-fallback className="font-display text-subtitle">
        {s.activeTitle}
      </h2>
      {activeLines(wayHome, freeWalk, units).map((line) => (
        <p key={line} className="text-small text-text-muted">
          {line}
        </p>
      ))}
      {onDismiss && (
        <div>
          <Button variant="quiet" onPress={onDismiss}>
            {s.activeAction}
          </Button>
        </div>
      )}
    </div>
  );
}
