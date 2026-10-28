// T10 owns this file: the /dev/loops page (dev only). Runs `useLoops` against
// the Worker in `VITE_API_BASE` for a London start (the Clapham Common spike
// start from pipeline/spikes/starts.json; never anyone's real address) and
// lists the state, its copy, the time to loops, every /loops request, and the
// loops with their scores. Evidence for T10 and a reference for T11.
//
// ?minutes=<n> picks the goal; ?capture=1 keeps the map readable for screenshots.
import {
  decodePolyline,
  offLeadVerdict,
  type Line,
  type Loop,
  type LoopsRequest,
} from '@offlead/core';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { LoopQuery, LoopsState } from '../features/loops/contract';
import { loopsStateCopy, useLoops } from '../features/loops/useLoops';
import { API_BASE } from '../lib/api/client';
import { WalkMap } from '../lib/map';
import { strings } from '../strings';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Segmented } from '../ui/Segmented';

const CLAPHAM = { lat: 51.4638, lng: -0.1502 };
const GOALS = ['20', '40', '60'] as const;

interface LoggedRequest {
  n: number;
  targetMeters: number;
  excludeSeeds: number[];
  status: number | 'failed' | 'aborted' | 'pending';
  ms: number | null;
  candidates: number | null;
}

/** Logs the page's /loops requests (wraps window.fetch while the page is open). */
function useLoopsRequestLog(): LoggedRequest[] {
  const [log, setLog] = useState<LoggedRequest[]>([]);
  useEffect(() => {
    const original = window.fetch;
    let n = 0;
    const update = (i: number, patch: Partial<LoggedRequest>) =>
      setLog((l) => l.map((r) => (r.n === i ? { ...r, ...patch } : r)));
    window.fetch = async (input, init) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url !== `${API_BASE}/loops`) return original(input, init);
      const i = ++n;
      const body = JSON.parse(String(init?.body ?? '{}')) as LoopsRequest;
      const t0 = performance.now();
      setLog((l) => [
        ...l,
        {
          n: i,
          targetMeters: body.targetMeters,
          excludeSeeds: body.excludeSeeds ?? [],
          status: 'pending',
          ms: null,
          candidates: null,
        },
      ]);
      try {
        const res = await original(input, init);
        const ms = Math.round(performance.now() - t0);
        const json = (await res
          .clone()
          .json()
          .catch(() => null)) as { candidates?: unknown[] } | null;
        update(i, { status: res.status, ms, candidates: json?.candidates?.length ?? null });
        return res;
      } catch (e) {
        update(i, {
          status: init?.signal?.aborted ? 'aborted' : 'failed',
          ms: Math.round(performance.now() - t0),
        });
        throw e;
      }
    };
    return () => {
      window.fetch = original;
    };
  }, []);
  return log;
}

function loopsOf(state: LoopsState): Loop[] {
  return state.status === 'ready' || state.status === 'partial' ? state.loops : [];
}

const VERDICT = {
  likely: strings.loops.offLeadBadge,
  unlikely: strings.loops.offLeadUnlikely,
  unknown: strings.loops.offLeadUnknown,
};

export default function LoopsDevPage() {
  const [{ capture, initialMinutes }] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    const minutes = params.get('minutes');
    return {
      capture: params.get('capture') === '1',
      initialMinutes: minutes && /^\d+$/.test(minutes) ? minutes : '40',
    };
  });
  const [minutes, setMinutes] = useState(initialMinutes);
  const query = useMemo<LoopQuery>(
    () => ({
      goal: { kind: 'time', minutes: Number(minutes) },
      start: CLAPHAM,
      startSource: 'postcode',
    }),
    [minutes],
  );
  const { state, shuffle, shuffling, retry } = useLoops(query);
  const log = useLoopsRequestLog();
  const [selected, setSelected] = useState(0);
  const loops = loopsOf(state);
  const route: Line | null = useMemo(() => {
    const loop = loops[Math.min(selected, loops.length - 1)];
    return loop ? decodePolyline(loop.geometry) : null;
  }, [loops, selected]);

  // Time from asking (a new goal, shuffle or retry) to a settled state.
  const asked = useRef(0);
  const [elapsed, setElapsed] = useState<number | null>(null);
  const settled = state.status !== 'loading' && !shuffling;
  useEffect(() => {
    if (!settled) {
      asked.current = performance.now();
      return;
    }
    const ms = Math.round(performance.now() - asked.current);
    const timer = window.setTimeout(() => setElapsed(ms), 0);
    (window as unknown as { __loops?: unknown }).__loops = { state, ms };
    return () => window.clearTimeout(timer);
  }, [settled, state]);

  return (
    <div className="flex min-h-full flex-col bg-bg text-text">
      <header className="flex flex-wrap items-center justify-between gap-space-2 px-space-3 pb-space-2 pt-[max(var(--ol-space-2),env(safe-area-inset-top))]">
        <div>
          <h1 className="text-subtitle font-black">Loops</h1>
          <p className="text-caption text-text-muted">
            useLoops · Clapham Common (London) · {API_BASE}
          </p>
        </div>
        <Segmented
          aria-label="Minutes"
          value={minutes}
          onChange={(v) => {
            setSelected(0);
            setMinutes(v);
          }}
          options={GOALS.map((g) => ({ value: g, label: `${g} min` }))}
        />
      </header>

      <section
        aria-label="State"
        className="mx-space-3 flex flex-col gap-space-1 rounded-md bg-surface p-space-3"
      >
        <p className="m-0 text-small text-text-muted">
          status <strong data-testid="loops-status">{state.status}</strong>
          {'reason' in state && (
            <>
              {' '}
              · reason <strong data-testid="loops-reason">{state.reason}</strong>
            </>
          )}
          {state.status === 'busy' && state.retryAfterSec !== undefined && (
            <> · retry after {state.retryAfterSec} s</>
          )}
          {shuffling && <> · shuffling</>}
          {elapsed !== null && settled && (
            <>
              {' '}
              · <span data-testid="loops-ms">{elapsed}</span> ms
            </>
          )}
        </p>
        <p className="m-0 font-body text-body" data-testid="loops-copy">
          {loopsStateCopy(state)}
        </p>
        <div className="flex flex-wrap gap-space-2 pt-space-1">
          <Button variant="secondary" onPress={shuffle} isDisabled={state.status === 'loading'}>
            {strings.loops.shuffle}
          </Button>
          <Button variant="secondary" onPress={retry}>
            {strings.loops.retry}
          </Button>
        </div>
      </section>

      <WalkMap
        className="mx-space-3 mt-space-3 h-[320px] shrink-0 overflow-hidden rounded-md"
        aria-label="Selected loop"
        route={route}
        initialView={{ center: [CLAPHAM.lng, CLAPHAM.lat], zoom: 14 }}
        preserveDrawingBuffer={capture}
        reducedMotion={capture}
        padding={{ top: 24, bottom: 24, left: 24, right: 24 }}
      />

      <section aria-label="Loops" className="flex flex-col gap-space-2 p-space-3">
        {loops.map((loop, i) => {
          const verdict = offLeadVerdict(loop.offLead);
          return (
            <button
              type="button"
              key={loop.id}
              onClick={() => setSelected(i)}
              aria-pressed={i === selected}
              className="flex cursor-pointer flex-col gap-space-1 rounded-md border-2 border-solid bg-surface p-space-3 text-left text-text outline-offset-2 focus-visible:outline-2 focus-visible:outline-accent aria-pressed:border-primary border-transparent"
              data-testid="loop-row"
            >
              <span className="font-display text-body font-extrabold">{loop.autoName}</span>
              <span className="text-small text-text-muted">
                {(loop.distanceM / 1000).toFixed(2)} km · {Math.round(loop.estDurationSec / 60)} min
                · seed {loop.seed} · {loop.id}
              </span>
              <span className="flex flex-wrap gap-space-1">
                <Badge variant="green">{Math.round(loop.greenShare * 100)}% green</Badge>
                <Badge variant="estimate">
                  {VERDICT[verdict]} ({loop.offLead.score.toFixed(2)}, confidence{' '}
                  {loop.offLead.confidence.toFixed(2)})
                </Badge>
              </span>
              <span className="text-caption text-text-muted">
                parks: {loop.parksPassed.join(', ') || 'none'}
              </span>
            </button>
          );
        })}
      </section>

      <section aria-label="Requests" className="px-space-3 pb-space-4">
        <h2 className="text-body font-extrabold">/loops requests</h2>
        <ol className="m-0 flex flex-col gap-space-1 pl-space-4 text-small" data-testid="loops-log">
          {log.map((r) => (
            <li key={r.n}>
              {r.targetMeters} m · excludeSeeds [{r.excludeSeeds.join(', ')}] · {r.status}
              {r.ms !== null && <> · {r.ms} ms</>}
              {r.candidates !== null && <> · {r.candidates} candidates</>}
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
