// Power warnings on the walking screen (SPEC J2 "Battery saver on: warn that
// recording may stop"; risk table: "guide users to exclude the app from
// sleeping apps"). Android only; on the web it renders nothing.
//
// - Battery saver on: a warning, with a button to its settings. Shown while
//   it's on; it can't be dismissed, because it is the likeliest reason a walk
//   would stop recording.
// - Samsung, and the app not yet "Unrestricted" for battery: a one-off tip to
//   set it, with a button to the app's info page. "Got it" hides it for good.
//   Samsung's sleeping-apps lists skip apps set to Unrestricted, and Android
//   reports that setting (isIgnoringBatteryOptimizations), so the tip also
//   goes once it's done.
//
// The status is read on mount, whenever the page comes back into view, and
// every 30 s while it's visible (Battery saver can be switched from the
// notification shade without the page ever hiding).
import { BatteryWarning } from '@phosphor-icons/react/dist/csr/BatteryWarning';
import { Info } from '@phosphor-icons/react/dist/csr/Info';
import { Capacitor } from '@capacitor/core';
import { useEffect, useState } from 'react';
import { Button } from '../../ui/Button';
import { OffleadNative } from '../../lib/platform/offleadNative';

/** New copy: needs founder sign-off (DESIGN.md §9 has no line for these yet). */
export const powerStrings = {
  saverTitle: 'Battery saver is on',
  saverBody: 'It can stop recording while your phone is in your pocket.',
  saverAction: 'Battery settings',
  sleepTitle: 'Keep Offlead awake on walks',
  sleepBody:
    'Samsung phones can put apps to sleep. In App info, open Battery and choose Unrestricted.',
  sleepAction: 'Open App info',
  sleepDismiss: 'Got it',
} as const;

const POLL_MS = 30_000;
export const SLEEP_TIP_KEY = 'offlead:sleeping-apps-tip';

export interface PowerState {
  powerSaveMode: boolean;
  /** "Unrestricted" battery use: exempt from battery optimisation. */
  unrestricted: boolean;
  samsung: boolean;
}

/** The phone's power state, or null on the web or if the phone can't say. */
export async function readPowerState(): Promise<PowerState | null> {
  if (!Capacitor.isNativePlatform()) return null;
  try {
    const [power, device] = await Promise.all([
      OffleadNative.powerStatus(),
      OffleadNative.deviceInfo().catch(() => ({ manufacturer: '', sdkInt: 0 })),
    ]);
    return {
      powerSaveMode: power.powerSaveMode,
      unrestricted: power.ignoringBatteryOptimizations,
      samsung: device.manufacturer === 'samsung',
    };
  } catch {
    return null;
  }
}

function tipDismissed(): boolean {
  try {
    return localStorage.getItem(SLEEP_TIP_KEY) === 'dismissed';
  } catch {
    return false;
  }
}

function dismissTip(): void {
  try {
    localStorage.setItem(SLEEP_TIP_KEY, 'dismissed');
  } catch {
    // Private storage unavailable: it just shows again next walk.
  }
}

function usePowerState(): PowerState | null {
  const [state, setState] = useState<PowerState | null>(null);
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    let live = true;
    const refresh = () => {
      if (document.visibilityState !== 'visible') return;
      void readPowerState().then((next) => {
        if (live) setState(next);
      });
    };
    refresh();
    const timer = setInterval(refresh, POLL_MS);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      live = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);
  return state;
}

const card = 'flex gap-space-2 rounded-md bg-surface px-space-3 py-space-2 text-small text-text';

export interface PowerNoticeProps {
  /** Hide the cards for now (another card has the room). The live region stays mounted. */
  suppressed?: boolean;
}

export function PowerNotice({ suppressed = false }: PowerNoticeProps) {
  const state = usePowerState();
  const [tipHidden, setTipHidden] = useState(tipDismissed);
  // One card at a time (two covered the map at large text): Battery saver first.
  const saver = !suppressed && state?.powerSaveMode === true;
  const showTip =
    !suppressed &&
    state !== null &&
    state.samsung &&
    !state.unrestricted &&
    !tipHidden &&
    !state.powerSaveMode;

  // The live region is always mounted, and the saver warning is written into it, so it is spoken
  // (a region that appears already full often is not). The cards themselves are plain boxes.
  return (
    <>
      <div role="status" className="sr-only" data-testid="power-live">
        {saver ? `${powerStrings.saverTitle}. ${powerStrings.saverBody}` : ''}
      </div>
      {(saver || showTip) && (
        <PowerCards saver={saver} showTip={showTip} onHideTip={() => setTipHidden(true)} />
      )}
    </>
  );
}

function PowerCards({
  saver,
  showTip,
  onHideTip,
}: {
  saver: boolean;
  showTip: boolean;
  onHideTip: () => void;
}) {
  return (
    <div className="flex flex-col gap-space-2" data-testid="power-notice">
      {saver && (
        <div className={card}>
          <BatteryWarning
            aria-hidden="true"
            size={24}
            weight="bold"
            className="shrink-0 text-warning"
          />
          <div className="flex flex-col items-start">
            <p className="font-semibold">{powerStrings.saverTitle}</p>
            <p className="text-text-muted">{powerStrings.saverBody}</p>
            <Button
              variant="quiet"
              className="-ml-space-3"
              onPress={() => void OffleadNative.openPowerSettings({ target: 'batterySaver' })}
            >
              {powerStrings.saverAction}
            </Button>
          </div>
        </div>
      )}
      {showTip && (
        <div className={card}>
          <Info aria-hidden="true" size={24} weight="bold" className="shrink-0 text-primary" />
          <div className="flex flex-col items-start">
            <p className="font-semibold">{powerStrings.sleepTitle}</p>
            <p className="text-text-muted">{powerStrings.sleepBody}</p>
            <div className="-ml-space-3 flex flex-wrap">
              <Button
                variant="quiet"
                onPress={() => void OffleadNative.openPowerSettings({ target: 'app' })}
              >
                {powerStrings.sleepAction}
              </Button>
              <Button
                variant="quiet"
                onPress={() => {
                  dismissTip();
                  onHideTip();
                }}
              >
                {powerStrings.sleepDismiss}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
