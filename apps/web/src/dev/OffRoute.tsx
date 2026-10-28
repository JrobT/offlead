// T13's /dev/off-route page (dev only): the off-route nudge in each state, with
// no Worker and no GPS. The full walking flow is wired at merge (T12).
//
//   ?state=on|nudge|offer|loading|active|error   starts in that state
//   ?bearing=<deg>                               where the arrow points (default 135)
//
// "Find a way home from here" runs a fake lookup: loading, then active (or
// error when "Make the next lookup fail" is on). Haptics are counted, not felt.
import type { OffRouteUpdate } from '@offlead/core';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { OffRouteNudge, type WayHomeState } from '../features/walking/OffRouteNudge';
import { Button } from '../ui/Button';

type DevState = 'on' | 'nudge' | 'offer' | 'loading' | 'active' | 'error';
const STATES: DevState[] = ['on', 'nudge', 'offer', 'loading', 'active', 'error'];

// A point on Clapham Common, London (a public fixture, never anyone's address).
const NEAREST: [number, number] = [-0.1475, 51.4588];

function update(status: OffRouteUpdate['status'], bearingDeg: number): OffRouteUpdate {
  return {
    status,
    event: status === 'off' ? 'nudge' : status === 'farOff' ? 'offerWayHome' : null,
    distanceM: status === 'on' ? 0 : 85,
    offForSec: status === 'farOff' ? 75 : status === 'off' ? 20 : 0,
    nearest: NEAREST,
    bearingDeg: status === 'on' ? undefined : bearingDeg,
    used: true,
  };
}

const WAY_HOME: WayHomeState = {
  status: 'active',
  coordinates: [NEAREST, [-0.1502, 51.4638]],
  distanceMeters: 1240,
};

export default function OffRoutePage() {
  const params = new URLSearchParams(window.location.search);
  const initial = (STATES as string[]).includes(params.get('state') ?? '')
    ? (params.get('state') as DevState)
    : 'nudge';
  const bearing = Number(params.get('bearing') ?? 135);

  const [state, setState] = useState<DevState>(initial);
  const [wayHomeOverride, setWayHomeOverride] = useState<WayHomeState | null>(null);
  const [failNext, setFailNext] = useState(initial === 'error');
  const [buzzes, setBuzzes] = useState(0);
  const timer = useRef<number | undefined>(undefined);

  // Count vibrations. A layout effect, so it is in place before the nudge's own
  // effect (children's passive effects run before their parent's) buzzes.
  useLayoutEffect(() => {
    const original = Object.getOwnPropertyDescriptor(Navigator.prototype, 'vibrate');
    Object.defineProperty(navigator, 'vibrate', {
      configurable: true,
      value: () => {
        setBuzzes((n) => n + 1);
        return true;
      },
    });
    return () => {
      Reflect.deleteProperty(navigator, 'vibrate');
      if (original) Object.defineProperty(Navigator.prototype, 'vibrate', original);
    };
  }, []);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const detector = useMemo(
    () => update(state === 'on' ? 'on' : state === 'nudge' ? 'off' : 'farOff', bearing),
    [state, bearing],
  );
  const wayHome: WayHomeState =
    wayHomeOverride ??
    (state === 'loading'
      ? { status: 'loading' }
      : state === 'active'
        ? WAY_HOME
        : state === 'error'
          ? { status: 'error' }
          : { status: 'idle' });

  const choose = (next: DevState) => {
    window.clearTimeout(timer.current);
    setWayHomeOverride(null);
    setState(next);
  };

  const find = useCallback(() => {
    window.clearTimeout(timer.current);
    setWayHomeOverride({ status: 'loading' });
    timer.current = window.setTimeout(() => {
      setWayHomeOverride(failNext ? { status: 'error' } : WAY_HOME);
      setFailNext(false);
    }, 800);
  }, [failNext]);

  const dismiss = () => {
    window.clearTimeout(timer.current);
    setWayHomeOverride(null);
    setState('on');
  };

  return (
    <main className="min-h-dvh bg-bg px-space-3 py-space-4 text-text">
      <h1 className="font-display text-title font-extrabold">Off-route nudge</h1>
      <p className="mt-space-1 text-small text-text-muted">
        Each state, with a fake lookup. Haptics sent: <span data-testid="buzzes">{buzzes}</span>
      </p>

      <div className="mt-space-3 flex flex-wrap gap-space-2" role="group" aria-label="State">
        {STATES.map((s) => (
          <Button
            key={s}
            variant={s === state ? 'primary' : 'secondary'}
            onPress={() => choose(s)}
            aria-pressed={s === state}
          >
            {s}
          </Button>
        ))}
      </div>
      <label className="mt-space-3 flex items-center gap-space-2 text-small">
        <input
          type="checkbox"
          checked={failNext}
          onChange={(e) => setFailNext(e.target.checked)}
          className="size-space-3"
        />
        Make the next lookup fail
      </label>

      <div className="mt-space-4">
        <OffRouteNudge
          update={detector}
          offerWayHome={state === 'offer' || state === 'loading' || state === 'error'}
          wayHome={wayHome}
          onFindWayHome={find}
          onDismiss={dismiss}
        />
      </div>
    </main>
  );
}
