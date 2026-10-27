import { CaretLeft } from '@phosphor-icons/react/dist/csr/CaretLeft';
import { Shuffle } from '@phosphor-icons/react/dist/csr/Shuffle';
import type { Goal, Loop } from '@offlead/core';
import { useRef, useState, type ReactNode } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router';
import { useDocumentTitle } from '../../app/Screen';
import { useGoBack } from '../../app/back';
import { lineBounds, WalkMap, type WalkMapHandle } from '../../lib/map';
import { useSettings } from '../../lib/settings';
import { strings } from '../../strings';
import { Button } from '../../ui/Button';
import { cx, focusRing } from '../../ui/cx';
import { Sheet, type SheetSnap } from '../../ui/Sheet';
import { TeemoSlot } from '../../ui/TeemoSlot';
import { useMediaQuery, WIDE_QUERY } from '../../ui/useMediaQuery';
import { WALKING_PATH } from '../walking/paths';
import { type LoopQuery, type LoopsState, type UseLoopsResult } from './contract';
import { LoopCarousel } from './LoopCarousel';
import { loopStrings } from './loopStrings';
import { decodeLoopLine } from './polyline';
import { contains, useMapSignals } from './useMapSignals';
import { useLoops } from './useLoopsSource';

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
  const query = readLoopQuery(useLocation().state);
  const result = useLoops(query);
  if (!query) return <Navigate to="/" replace />;
  return <LoopOptionsView query={query} result={result} />;
}

function statusText(state: LoopsState): string {
  switch (state.status) {
    case 'loading':
      return loopStrings.loading;
    case 'ready':
      return loopStrings.ready(state.loops.length);
    case 'partial':
      return state.loops.length === 1 ? loopStrings.onlyOne : loopStrings.onlyTwo;
    case 'none':
      return loopStrings.none;
    case 'offline':
      return loopStrings.offline;
    case 'busy':
      return loopStrings.busy;
    case 'error':
      return loopStrings.error;
  }
}

export interface LoopOptionsViewProps {
  query: LoopQuery;
  result: UseLoopsResult;
}

/** The screen without the hook, so tests can hand it any state. */
export function LoopOptionsView({ query, result }: LoopOptionsViewProps) {
  useDocumentTitle(loopStrings.title);
  const { state, shuffle, shuffling, retry } = result;
  const navigate = useNavigate();
  const goBack = useGoBack();
  const docked = useMediaQuery(WIDE_QUERY);
  const { settings } = useSettings();
  const mapRef = useRef<WalkMapHandle>(null);
  const signals = useMapSignals(mapRef);
  const [snap, setSnap] = useState<SheetSnap>('half');
  const [sheetHeight, setSheetHeight] = useState(0);

  const loops = 'loops' in state ? state.loops : EMPTY;
  const loopsKey = loops.map((l) => l.id).join('|');
  // Which card is showing, reset to the first whenever the set of loops changes.
  const [pick, setPick] = useState({ key: loopsKey, index: 0 });
  const index = Math.min(pick.key === loopsKey ? pick.index : 0, Math.max(loops.length - 1, 0));
  const selected = loops[index] ?? null;
  const line = selected ? decodeLoopLine(selected.geometry) : null;
  const framed = contains(signals.view, line ? lineBounds(line) : null) ? selected?.id : '';

  const units = settings?.units ?? 'km';
  const text = statusText(state);

  function start() {
    if (!selected) return;
    void navigate(WALKING_PATH, { state: { loopId: selected.id, loop: selected } });
  }

  const padding = docked
    ? { top: 48, right: 48, bottom: 48, left: 48 }
    : { top: 72, right: 32, bottom: sheetHeight + 24, left: 32 };

  const ready = state.status === 'ready' || state.status === 'partial';
  let actions: ReactNode;
  if (ready) {
    actions = (
      <>
        <Button variant="secondary" onPress={shuffle} isLoading={shuffling} className="shrink-0">
          <Shuffle size={20} weight="regular" aria-hidden />
          {loopStrings.shuffle}
        </Button>
        <Button onPress={start} className="min-w-0 flex-1">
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
          <Shuffle size={20} weight="regular" aria-hidden />
          {loopStrings.retry}
        </Button>
        <Button onPress={goBack} className="min-w-0 flex-1">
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
        <Button onPress={retry} className="min-w-0 flex-1">
          {loopStrings.retry}
        </Button>
      </>
    );
  }

  return (
    <main
      data-testid="loop-options"
      data-loops-state={state.status}
      data-shuffling={shuffling ? 'true' : 'false'}
      data-selected-loop={selected?.id ?? ''}
      data-selected-index={selected ? index : ''}
      data-framed-loop={framed ?? ''}
      data-map-moves={signals.moves}
      data-map-last-move-ms={signals.lastMoveMs}
      data-map-moving={signals.moving ? 'true' : 'false'}
      data-map-idle={signals.idle ? 'true' : 'false'}
      className="relative flex h-dvh flex-col overflow-hidden bg-bg text-text md:flex-row"
    >
      <div className="absolute inset-0 md:static md:min-w-0 md:flex-1">
        <WalkMap
          ref={mapRef}
          className="size-full"
          aria-label={loopStrings.mapLabel}
          route={line}
          initialView={{ center: [query.start.lng, query.start.lat], zoom: 14 }}
          padding={padding}
        />
        <button
          type="button"
          onClick={goBack}
          aria-label={strings.nav.back}
          className={cx(
            'absolute left-[max(var(--ol-space-3),var(--ol-inset-left))] top-[calc(var(--ol-inset-top)+var(--ol-space-3))] z-20',
            'flex size-touch cursor-pointer items-center justify-center rounded-pill bg-bg text-text',
            'hover:bg-surface active:scale-95 motion-reduce:transition-none',
            focusRing,
          )}
        >
          <CaretLeft size={24} weight="regular" aria-hidden />
        </button>
      </div>

      <Sheet
        label={loopStrings.sheetLabel}
        handleLabel={loopStrings.handleLabel}
        snap={snap}
        onSnapChange={setSnap}
        onSettled={(info) => setSheetHeight(info.height)}
        header={
          <div className="flex flex-col gap-space-1 px-space-3 pb-space-2 md:pt-[calc(var(--ol-inset-top)+var(--ol-space-5))]">
            <h1
              aria-live="polite"
              data-testid="loop-status"
              className="m-0 font-display text-subtitle font-extrabold"
            >
              {text}
            </h1>
            {ready && selected && selected.pins.length === 0 && (
              <p className="m-0 text-small text-text-muted">{loopStrings.noDogData}</p>
            )}
          </div>
        }
        footer={
          actions && (
            <div className="flex gap-space-2 px-space-3 pt-space-2 pb-[max(var(--ol-space-3),var(--ol-inset-bottom))]">
              {actions}
            </div>
          )
        }
        expanded={selected && <LoopDetails loop={selected} />}
      >
        {ready ? (
          <LoopCarousel
            key={loopsKey}
            loops={loops}
            units={units}
            activeIndex={index}
            onActiveChange={(i) => setPick({ key: loopsKey, index: i })}
          />
        ) : (
          <div
            data-testid="loop-teemo"
            data-pose={state.status === 'loading' ? 'sniff' : 'oops'}
            className="flex justify-center pt-space-2 pb-space-3"
          >
            <TeemoSlot size={96} />
          </div>
        )}
      </Sheet>
    </main>
  );
}

/** What only the full sheet has room for: the parks on the way, and why "estimate". */
function LoopDetails({ loop }: { loop: Loop }) {
  return (
    <section
      aria-label={loopStrings.detailsTitle}
      className="flex flex-col gap-space-2 px-space-3 pb-space-3"
    >
      {loop.parksPassed.length > 0 && (
        <p className="m-0 text-body">{loopStrings.passes(loop.parksPassed)}</p>
      )}
      <p className="m-0 text-small text-text-muted">{loopStrings.offLeadWhy}</p>
    </section>
  );
}
