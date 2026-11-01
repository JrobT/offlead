import { CaretLeft } from '@phosphor-icons/react/dist/csr/CaretLeft';
import { Shuffle } from '@phosphor-icons/react/dist/csr/Shuffle';
import {
  formatDistance,
  type Goal,
  type Line,
  type Loop,
  type LoopMode,
  type Position,
} from '@offlead/core';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router';
import { useDocumentTitle } from '../../app/Screen';
import { useGoBack } from '../../app/back';
import { configuredDogData } from '../../lib/dogData/config';
import { lineBounds, WalkMap, type WalkMapHandle } from '../../lib/map';
import { MapZoom } from '../../lib/map/MapZoom';
import { RecenterButton } from '../../lib/map/RecenterButton';
import { useSettings } from '../../lib/settings';
import { strings } from '../../strings';
import { Button } from '../../ui/Button';
import { cx, focusRing } from '../../ui/cx';
import { Presence } from '../../ui/motion/Presence';
import { Sheet, type SheetSnap } from '../../ui/Sheet';
import type { TeemoPose } from '../../ui/teemo/art';
import { Teemo } from '../../ui/teemo/Teemo';
import { useFocusRescue } from '../../ui/useFocusRescue';
import { useHeld } from '../../ui/useHeld';
import { useMediaQuery, WIDE_QUERY } from '../../ui/useMediaQuery';
import { usePlaceTools } from '../places/usePlaceTools';
import { SendLoop } from '../share/SendLoop';
import { WALKING_PATH } from '../walking/paths';
import { useEntitlement } from '../../lib/entitlement/useEntitlement';
import { type LoopQuery, type LoopsState, type UseLoopsResult } from './contract';
import { AccessLandNote, startsAwayM } from './LoopCard';
import { LoopCarousel } from './LoopCarousel';
import { LoopModesControl } from './LoopModesControl';
import { useLoopModes } from './loopModes';
import { MapCredits } from './MapCredits';
import { SwapIn } from './SwapIn';
import { loopStrings } from './loopStrings';
import { decodeLoopLine } from './polyline';
import { contains, useMapSignals } from './useMapSignals';
import { useAccessLand } from './useAccessLand';
import { useLoopRuleNote } from './useLoopRuleNote';
import { useLoops } from './useLoopsSource';
import { loopsStateCopy } from './useLoops';
import { trackLoopSelected } from '../../lib/telemetry';

const EMPTY: Loop[] = [];

function isGoal(value: unknown): value is Goal {
  if (typeof value !== 'object' || value === null) return false;
  const g = value as Record<string, unknown>;
  if (g.kind === 'time') return typeof g.minutes === 'number' && g.minutes > 0;
  if (g.kind === 'steps') return typeof g.steps === 'number' && g.steps > 0;
  return false;
}

/** Router state that is really a `LoopQuery`, or null (a deep link has none). */
export function readLoopQuery(state: unknown): LoopQuery | null {
  if (typeof state !== 'object' || state === null) return null;
  const q = state as Record<string, unknown>;
  const start = q.start as Record<string, unknown> | null | undefined;
  const ok =
    isGoal(q.goal) &&
    (q.startSource === 'gps' || q.startSource === 'postcode') &&
    typeof start === 'object' &&
    start !== null &&
    Number.isFinite(start.lat) &&
    Number.isFinite(start.lng);
  return ok ? (state as LoopQuery) : null;
}

/**
 * Route options (SPEC §9, J1): the map with up to three loops on a bottom
 * sheet. Reads the `LoopQuery` the goal screen sent; with none (a deep link)
 * it goes back to Walk.
 */
export function LoopOptions() {
  const base = readLoopQuery(useLocation().state);
  // Loop options (T39) are chosen here and remembered on the phone; a change is a new load.
  const [storedModes, setModes] = useLoopModes();
  const { unlocked } = useEntitlement();
  // The free version never sends options, even ones remembered from before (Offlead Unlock).
  const modes = unlocked ? storedModes : NO_MODES;
  const query = base ? { ...base, modes } : null;
  const result = useLoops(query);
  if (!query) return <Navigate to="/" replace />;
  // Keyed by the goal and start, so a new goal starts with nothing left over from the last. Not
  // by the options: changing one keeps the map and the sheet, and loads loops afresh.
  return (
    <LoopOptionsView
      key={JSON.stringify(base)}
      query={query}
      result={result}
      onModesChange={setModes}
    />
  );
}

const NO_MODES: LoopMode[] = [];

type WithLoops = Extract<LoopsState, { loops: Loop[] }>;

const keyOf = (loops: readonly Loop[]) => loops.map((l) => l.id).join('|');

/**
 * "Try again", counting down when the Worker said how long to wait (a 429 carries
 * Retry-After), so quick repeats don't just bounce off the limit. It remounts for each
 * failure, so each one starts its own count.
 */
function RetryButton({
  seconds,
  onPress,
  variant = 'primary',
  className,
  icon,
}: {
  seconds?: number;
  onPress: () => void;
  variant?: 'primary' | 'secondary';
  className?: string;
  icon?: ReactNode;
}) {
  const [left, setLeft] = useState(seconds ?? 0);
  useEffect(() => {
    if (!seconds) return;
    const id = window.setInterval(() => setLeft((n) => Math.max(0, n - 1)), 1000);
    return () => window.clearInterval(id);
  }, [seconds]);
  const waiting = left > 0;
  return (
    // aria-disabled, not disabled: while it counts down the button keeps focus, and its text (the
    // seconds left are information) stays at body contrast instead of the disabled style (M7).
    <Button
      variant={variant}
      onPress={waiting ? undefined : onPress}
      aria-disabled={waiting || undefined}
      data-testid="loop-retry"
      className={cx(
        className,
        waiting && 'cursor-not-allowed bg-surface text-text-muted shadow-none',
        waiting && variant === 'primary' && 'press:translate-y-0',
      )}
    >
      {icon}
      {waiting ? loopStrings.retryIn(left) : loopStrings.retry}
    </Button>
  );
}

/**
 * The top safe-area inset in px (the status bar, edge to edge on Android), which is a CSS
 * expression (`--ol-inset-top`), so it is measured on a zero-width probe element.
 */
function useInsetTop(probe: React.RefObject<HTMLElement | null>): number {
  const [inset, setInset] = useState(0);
  useLayoutEffect(() => {
    const el = probe.current;
    if (!el) return;
    const read = () => setInset(el.offsetHeight);
    read();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(read);
    observer.observe(el);
    return () => observer.disconnect();
  }, [probe]);
  return inset;
}

/**
 * How far down the map's own controls reach (Back, Re-centre, the credits "i"), plus a gap: the
 * sheet never rises past it (S1). Measured from the Back button, because a row of 48 px targets
 * is a fixed size but its top is the status bar's inset.
 */
function useControlsBottom(back: React.RefObject<HTMLElement | null>, inset: number): number {
  const [bottom, setBottom] = useState(0);
  useLayoutEffect(() => {
    const el = back.current;
    if (!el) return;
    const read = () => setBottom(el.offsetTop + el.offsetHeight + 8);
    read();
  }, [back, inset]);
  return bottom;
}

export interface LoopOptionsViewProps {
  query: LoopQuery;
  result: UseLoopsResult;
  /** Shows the loop options control (T39) beside Back; without it there is none. */
  onModesChange?: ((modes: LoopMode[]) => void) | undefined;
}

/** The screen without the hook, so tests can hand it any state. */
export function LoopOptionsView({ query, result, onModesChange }: LoopOptionsViewProps) {
  const { unlocked } = useEntitlement();
  useDocumentTitle(loopStrings.title);
  const { state, shuffle, shuffling, retry } = result;
  const navigate = useNavigate();
  const goBack = useGoBack();
  const docked = useMediaQuery(WIDE_QUERY);
  const { settings } = useSettings();
  const mapRef = useRef<WalkMapHandle>(null);
  const placeTools = usePlaceTools();
  const insetProbe = useRef<HTMLDivElement>(null);
  const insetTop = useInsetTop(insetProbe);
  const backRef = useRef<HTMLButtonElement>(null);
  // Shuffle turns into "Try again in N s" (another button) when a shuffle comes back busy: focus
  // goes to the new one rather than to the top of the page.
  const actionsRef = useRef<HTMLDivElement>(null);
  useFocusRescue(
    () => actionsRef.current,
    () => actionsRef.current?.querySelector<HTMLElement>('button'),
  );
  const controlsBottom = useControlsBottom(backRef, insetTop);
  // The map's chunk failed to load: its own message sits under the sheet, so the sheet says it.
  const [mapRetry, setMapRetry] = useState<(() => void) | null>(null);
  const [snap, setSnap] = useState<SheetSnap>('half');
  const [sheetHeight, setSheetHeight] = useState(0);

  // The last loops we had. A shuffle that fails (the Worker allows 6 /loops a minute and a
  // shuffle can use 2) replaces the state with busy, offline or error; the loops are still
  // good, so they stay on the cards and the message goes in the header.
  // Loops found with other loop options are not held while the new ones load (T39).
  const modes = query.modes ?? [];
  const modesKey = modes.join('.');
  const fresh = state.status === 'ready' || state.status === 'partial' ? state : null;
  const [held, setHeld] = useState<{ state: WithLoops; modes: string } | null>(null);
  if (
    fresh &&
    (!held || held.modes !== modesKey || keyOf(held.state.loops) !== keyOf(fresh.loops))
  ) {
    setHeld({ state: fresh, modes: modesKey });
  }
  const kept = held?.modes === modesKey ? held.state : null;
  const failed = state.status === 'busy' || state.status === 'offline' || state.status === 'error';
  const holding = !fresh && kept !== null && (failed || state.status === 'loading');
  const shown: WithLoops | null = fresh ?? (holding ? kept : null);
  const busyShuffle = shuffling || (holding && state.status === 'loading');

  const loops = shown?.loops ?? EMPTY;
  const loopsKey = keyOf(loops);
  // Which card is showing, reset to the first whenever the set of loops changes.
  const [pick, setPick] = useState({ key: loopsKey, index: 0 });
  const index = Math.min(pick.key === loopsKey ? pick.index : 0, Math.max(loops.length - 1, 0));
  const selected = loops[index] ?? null;
  // What the mapped dog rules say about it (T38): a "mapped rule" line, never the legal position.
  const ruleNote = useLoopRuleNote(selected);
  const heldRule = useHeld(ruleNote);
  const routeLine = selected ? decodeLoopLine(selected.geometry) : null;
  const line = routeLine && routeLine.length >= 2 ? routeLine : null;
  // Where the walker is (their start: GPS or the postcode), as the walking map's position dot.
  // A loop starts at its point nearest them (decision 67); when that is more than 150 m away,
  // a faint dashed line shows the walk to it, and the map frames both.
  const { lat, lng } = query.start;
  const walker = useMemo((): Position => [lng, lat], [lat, lng]);
  const firstPoint = line?.[0];
  const away = selected && line ? startsAwayM(selected, line) : null;
  // A new array each render, like the line: the map keys it by its points.
  const connector: Line | null = away !== null && firstPoint ? [walker, firstPoint] : null;
  const loopBounds = line ? lineBounds(connector ? [...line, ...connector] : line) : null;
  const signals = useMapSignals(mapRef, docked ? 0 : sheetHeight, loopBounds);
  const inView = contains(signals.view, loopBounds);
  const framed = inView ? selected?.id : '';

  // The re-centre button: once the loop has left the part of the map the sheet doesn't cover.
  // Not before a move has finished since this loop was picked: the map is still on its way to it.
  const selectedId = selected?.id ?? '';
  const [seen, setSeen] = useState({ id: selectedId, moves: signals.moves });
  if (seen.id !== selectedId) setSeen({ id: selectedId, moves: signals.moves });
  const showRecentre =
    loopBounds !== null &&
    signals.view !== null &&
    signals.moves > seen.moves &&
    !signals.moving &&
    !inView;
  const recentre = (
    <RecenterButton
      visible={showRecentre}
      label={loopStrings.recentre}
      onPress={() => mapRef.current?.flyToLoop(loopBounds ?? undefined)}
    />
  );

  const units = settings?.units ?? 'km';
  const mapDescription = selected
    ? loopStrings.mapDescription(
        formatDistance(selected.distanceM, units),
        Math.round(Math.min(1, Math.max(0, selected.greenShare)) * 100),
      )
    : undefined;
  const text = loopsStateCopy(holding && state.status === 'loading' ? kept : state);
  const retryAfter = state.status === 'busy' ? state.retryAfterSec : undefined;

  function setMapRetryFrom(retry: (() => void) | null) {
    setMapRetry(() => retry);
  }

  function start() {
    if (!selected) return;
    trackLoopSelected(index);
    void navigate(WALKING_PATH, { state: { loopId: selected.id, loop: selected } });
  }

  // On a phone the map is what the sheet doesn't cover, and the loop is framed in that strip: above
  // the sheet's real top edge (plus 24 px), and below the row of Back and the credits "i" (the
  // status bar's inset, then 16 + 48 px). The map frames again whenever the sheet's height
  // changes: a snap, a card that needs more room, a text size.
  const padding = docked
    ? { top: 48, right: 48, bottom: 48, left: 48 }
    : { top: insetTop + 64, right: 32, bottom: sheetHeight + 24, left: 32 };

  // One picture per cause (X3, finding 15), from the poses Teemo has: sniffing while it looks,
  // lying down with no signal, sitting for "nothing here", oops for a fault.
  const statePose: TeemoPose =
    state.status === 'loading'
      ? 'sniff'
      : state.status === 'offline'
        ? 'rest'
        : state.status === 'none'
          ? 'idle'
          : 'oops';
  const shuffleIcon = <Shuffle size={20} weight="regular" aria-hidden />;
  let actions: ReactNode;
  if (shown) {
    actions = (
      <>
        {holding && failed ? (
          <RetryButton
            variant="secondary"
            onPress={retry}
            seconds={retryAfter}
            icon={shuffleIcon}
            className="shrink-0"
          />
        ) : (
          <Button
            variant="secondary"
            onPress={shuffle}
            isLoading={busyShuffle}
            className="shrink-0"
          >
            {shuffleIcon}
            {loopStrings.shuffle}
          </Button>
        )}
        <Button onPress={start} className="min-w-fit flex-1">
          {loopStrings.start}
        </Button>
      </>
    );
  } else if (state.status === 'loading') {
    actions = null;
  } else if (state.status === 'none') {
    actions = (
      <>
        <Button variant="secondary" onPress={shuffle} isLoading={shuffling} className="shrink-0">
          {shuffleIcon}
          {loopStrings.retry}
        </Button>
        <Button onPress={goBack} className="min-w-fit flex-1">
          {loopStrings.changeTime}
        </Button>
      </>
    );
  } else {
    actions = (
      <>
        <Button variant="secondary" onPress={goBack} className="shrink-0">
          {loopStrings.changeTime}
        </Button>
        <RetryButton onPress={retry} seconds={retryAfter} className="min-w-fit flex-1" />
      </>
    );
  }

  return (
    <main
      data-testid="loop-options"
      data-loops-state={state.status}
      data-loop-modes={modesKey}
      data-holding={holding ? 'true' : 'false'}
      data-shuffling={busyShuffle ? 'true' : 'false'}
      data-selected-loop={selected?.id ?? ''}
      data-selected-index={selected ? index : ''}
      data-framed-loop={framed ?? ''}
      data-route-box={signals.routeBox?.join(',') ?? ''}
      data-connector={connector ? 'true' : 'false'}
      data-map-moves={signals.moves}
      data-map-last-move-ms={signals.lastMoveMs}
      data-map-moving={signals.moving ? 'true' : 'false'}
      data-map-idle={signals.idle ? 'true' : 'false'}
      className="relative flex h-dvh flex-col overflow-hidden bg-bg text-text md:flex-row"
    >
      {/* On a phone the map's own credit line is hidden (the sheet would cover it) and the credits
          are the "i" at the top right, clear of Back and of the sheet. */}
      <div
        ref={insetProbe}
        aria-hidden="true"
        className="pointer-events-none absolute left-0 top-0 h-[var(--ol-inset-top)] w-0"
      />
      <div className="absolute inset-0 md:static md:min-w-0 md:flex-1 max-md:[&_[data-testid=map-credits]]:hidden">
        {/* Back and the map's controls come first in the page, so Tab reaches them before the map
            canvas and its credit links; z-20 keeps them above the map on screen (M6). */}
        <button
          ref={backRef}
          type="button"
          onClick={goBack}
          aria-label={strings.nav.back}
          className={cx(
            'absolute left-[max(var(--ol-space-3),var(--ol-inset-left))] top-[calc(var(--ol-inset-top)+var(--ol-space-3))] z-20',
            'flex size-touch cursor-pointer items-center justify-center rounded-pill bg-bg text-text',
            'hover:bg-surface ol-press',
            focusRing,
          )}
        >
          <CaretLeft size={24} weight="regular" aria-hidden />
        </button>
        {/* The loop options (T39), beside Back: on the map, so the sheet keeps its height. */}
        {onModesChange && (
          <LoopModesControl
            modes={modes}
            onChange={onModesChange}
            className="absolute left-[calc(max(var(--ol-space-3),var(--ol-inset-left))+var(--ol-touch)+var(--ol-space-2))] top-[calc(var(--ol-inset-top)+var(--ol-space-3))] z-20"
            unlocked={unlocked}
          />
        )}
        {/* Back is top-left; the map's controls are top-right, in the same row, so they are always
            above the sheet (it never rises into them: its `topReserve`), whatever the snap or text size. */}
        <div className="pointer-events-none absolute right-[max(var(--ol-space-2),var(--ol-inset-right))] top-[calc(var(--ol-inset-top)+var(--ol-space-3))] z-20 flex items-start gap-space-2 md:right-space-3">
          {/* Zoom in and out for a phone, as buttons (a pinch has no single-pointer alternative);
              wide screens have the pair the map draws down its right edge (M10). */}
          <MapZoom
            horizontal
            className="md:hidden"
            onZoomIn={() => mapRef.current?.zoomIn()}
            onZoomOut={() => mapRef.current?.zoomOut()}
          />
          {recentre}
          <MapCredits placement="below" className="md:hidden" />
        </div>
        <WalkMap
          ref={mapRef}
          className="size-full"
          aria-label={loopStrings.mapLabel}
          description={mapDescription}
          zoomControls
          unlocked={unlocked}
          onFailure={setMapRetryFrom}
          route={line}
          position={walker}
          connector={connector}
          pinsUrl={configuredDogData()?.pins ?? null}
          // The open access land the cards test loops against (T41): credited where it is used.
          extraAttribution={loopStrings.accessLandCredit}
          {...placeTools.mapProps}
          initialView={{ center: [query.start.lng, query.start.lat], zoom: 14 }}
          padding={padding}
          coveredBottom={docked ? 0 : sheetHeight}
        />
      </div>

      <Sheet
        label={loopStrings.sheetLabel}
        handleLabel={loopStrings.handleLabel}
        snap={snap}
        onSnapChange={setSnap}
        onSettled={(info) => setSheetHeight(info.height)}
        topReserve={controlsBottom || undefined}
        bodyLabel={loopStrings.bodyLabel}
        header={
          <div className="flex flex-col gap-space-1 px-space-3 pb-space-2 md:pt-[calc(var(--ol-inset-top)+var(--ol-space-5))]">
            {/* The heading is static (it is focused on arrival, and a live heading read twice). Later
                changes of state are spoken from this region, which stays mounted. */}
            <div role="status" className="sr-only" data-testid="loop-status-live">
              {text}
            </div>
            <h1
              data-testid="loop-status"
              // When the sheet is squeezed (200% text) the heading drops a size, so the card keeps room.
              className="m-0 font-display text-subtitle font-extrabold group-data-[squeezed=true]/sheet:text-body"
            >
              {text}
            </h1>
            {fresh?.status === 'ready' &&
              selected?.alsoPasses &&
              selected.alsoPasses.length > 0 && (
                <p data-testid="loop-passes" className="m-0 text-small text-text-muted">
                  {loopStrings.alsoPasses(selected.alsoPasses)}
                </p>
              )}
            {/* M3: fades in and rises; leaves by closing its space. The header's gap stays until a
                line unmounts, so the line carries its own (`pt-space-1`) and cancels one gap. */}
            <Presence show={fresh !== null && ruleNote !== null} className="-mt-space-1">
              <p data-testid="loop-rule-note" className="m-0 pt-space-1 text-small text-text-muted">
                {heldRule && loopStrings.ruleNote[heldRule]}
              </p>
            </Presence>
            {mapRetry && (
              <div role="alert" className="flex flex-wrap items-center gap-x-space-2">
                <p className="m-0 text-body">{loopStrings.mapFailed}</p>
                <Button variant="quiet" className="-ml-space-2" onPress={mapRetry}>
                  {loopStrings.retry}
                </Button>
              </div>
            )}
          </div>
        }
        footer={
          actions && (
            <div
              ref={actionsRef}
              className="flex flex-wrap gap-space-2 px-space-3 pt-space-2 pb-[max(var(--ol-space-3),var(--ol-inset-bottom))]"
            >
              {actions}
            </div>
          )
        }
        expanded={selected && <LoopDetails loop={selected} modes={modes} />}
      >
        {/* Loading to loops, and a shuffle's old loops to new, cross-fade through a light blur (M5, M9). */}
        <SwapIn swapKey={shown ? `loops:${loopsKey}` : 'teemo'}>
          {shown ? (
            <>
              <LoopCarousel
                key={loopsKey}
                loops={loops}
                units={units}
                activeIndex={index}
                onActiveChange={(i) => setPick({ key: loopsKey, index: i })}
                unlocked={unlocked}
              />
              {selected && (
                <SendLoop
                  key={`send-${selected.id}`}
                  loop={selected}
                  units={units}
                  className="px-space-3"
                />
              )}
            </>
          ) : (
            <div
              data-testid="loop-teemo"
              data-pose={statePose}
              className="flex justify-center pt-space-2 pb-space-3"
            >
              <Teemo pose={statePose} size={96} />
            </div>
          )}
        </SwapIn>
      </Sheet>
      {placeTools.dialog}
    </main>
  );
}

/**
 * What only the full sheet has room for: why "estimate", and the full open access land banner. The parks on the way are named in the
 * "Passes …" line above (`alsoPasses`); `parksPassed` holds ids, never shown.
 */
function LoopDetails({ loop, modes }: { loop: Loop; modes: readonly LoopMode[] }) {
  // The full open access land banner (T41); the card carries its first lines.
  const accessLand = useAccessLand(loop);
  return (
    <section
      aria-label={loopStrings.detailsTitle}
      className="flex flex-col gap-space-2 px-space-3 pb-space-3"
    >
      {accessLand && <AccessLandNote detail />}
      <p className="m-0 text-small text-text-muted">{loopStrings.offLeadWhy}</p>
      {/* What each loop option on does, and what it can't promise (T39). */}
      {modes.map((mode) => (
        <p
          key={mode}
          data-testid={`loop-mode-help-${mode}`}
          className="m-0 text-small text-text-muted"
        >
          {loopStrings.modesHelp[mode]}
        </p>
      ))}
    </section>
  );
}
