// T13's /dev/off-route page (dev only): the off-route nudge in each state, with
// no GPS. The full walking flow is wired at merge (T12).
//
//   ?state=on|nudge|offer|active|straight   starts in that state
//   ?bearing=<deg>                          where the arrow points (default 135)
//
// "Find a way home from here" shows a fixed way home at once, as the phone works
// it out on the spot (decision 67). `straight` is one with a long straight leg.
// Haptics are counted, not felt.
import type { OffRouteUpdate } from '@offlead/core';
import { useLayoutEffect, useMemo, useState } from 'react';
import { OffRouteNudge, type WayHomeState } from '../features/walking/OffRouteNudge';
import { Button } from '../ui/Button';

type DevState = 'on' | 'nudge' | 'offer' | 'active' | 'straight';
const STATES: DevState[] = ['on', 'nudge', 'offer', 'active', 'straight'];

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
  durationSeconds: 1030,
  straightMeters: 0,
};
const WAY_HOME_STRAIGHT: WayHomeState = { ...WAY_HOME, straightMeters: 320 };

export default function OffRoutePage() {
  const params = new URLSearchParams(window.location.search);
  const initial = (STATES as string[]).includes(params.get('state') ?? '')
    ? (params.get('state') as DevState)
    : 'nudge';
  const bearing = Number(params.get('bearing') ?? 135);

  const [state, setState] = useState<DevState>(initial);
  const [found, setFound] = useState(false);
  const [buzzes, setBuzzes] = useState(0);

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

  const detector = useMemo(
    () => update(state === 'on' ? 'on' : state === 'nudge' ? 'off' : 'farOff', bearing),
    [state, bearing],
  );
  const wayHome: WayHomeState =
    state === 'straight'
      ? WAY_HOME_STRAIGHT
      : state === 'active' || found
        ? WAY_HOME
        : { status: 'idle' };

  const choose = (next: DevState) => {
    setFound(false);
    setState(next);
  };

  const dismiss = () => {
    setFound(false);
    setState('on');
  };

  return (
    <main className="min-h-dvh bg-bg px-space-3 py-space-4 text-text">
      <h1 className="font-display text-title font-extrabold">Off-route nudge</h1>
      <p className="mt-space-1 text-small text-text-muted">
        Each state, with a fixed way home. Haptics sent: <span data-testid="buzzes">{buzzes}</span>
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

      <div className="mt-space-4">
        <OffRouteNudge
          update={detector}
          offerWayHome={state === 'offer'}
          wayHome={wayHome}
          onFindWayHome={() => setFound(true)}
          onDismiss={dismiss}
        />
      </div>
    </main>
  );
}
