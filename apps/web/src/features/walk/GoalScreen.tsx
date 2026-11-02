import type { Goal, LatLng } from '@offlead/core';
import { GearSix } from '@phosphor-icons/react/dist/csr/GearSix';
import { LockSimple } from '@phosphor-icons/react/dist/csr/LockSimple';
import { lazy, Suspense, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { Capacitor } from '@capacitor/core';
import { Screen, useDocumentTitle } from '../../app/Screen';
import { geo } from '../../lib/platform/geo';
import { OffleadNative } from '../../lib/platform/offleadNative';
import { strings } from '../../strings';
import { Button } from '../../ui/Button';
import { Chip, ChipGroup } from '../../ui/Chip';
import { Segmented } from '../../ui/Segmented';
import { Teemo } from '../../ui/teemo/Teemo';
import { LOOPS_PATH, type LoopQuery, type StartSource } from '../loops/contract';
import { Field } from './Field';
import { HomeMap } from './HomeMap';
import { postcodeStartChosen } from './intro';
import {
  goalValue,
  isPreset,
  makeGoal,
  parseCustom,
  presetsFor,
  readLastGoal,
  saveLastGoal,
  type GoalKind,
} from './goal';
import { LocationExplainer, PostcodeEntry } from './StartPoint';
import { getFix } from './startPointApi';

// Its own chunk: the history reader and formatters would otherwise join the first load (150 KB budget).
const LastWalk = lazy(() => import('./LastWalk').then((m) => ({ default: m.LastWalk })));

const t = strings.goal;

/** What sits under the chips: nothing until a goal is chosen. */
type Phase =
  | { step: 'idle' }
  | { step: 'locating' }
  | { step: 'explain'; goal: Goal }
  | { step: 'postcode'; goal: Goal; intro: string; locationOff?: boolean };

const KIND_OPTIONS = [
  { value: 'time', label: t.timeLabel },
  { value: 'steps', label: t.stepsLabel },
];

/**
 * Walk home (SPEC J1). Nothing but Teemo on the illustrated map, the greeting
 * and the goal choice shows at first; the map takes the height the controls
 * leave (T34). Choosing a goal asks for a start point: a position fix if location
 * is allowed, an explainer first time, a postcode when it isn't. Then it
 * hands a `LoopQuery` to the loops screen.
 */
export function GoalScreen() {
  useDocumentTitle(strings.appName);
  const navigate = useNavigate();
  const [kind, setKind] = useState<GoalKind>('time');
  const [chosen, setChosen] = useState<Goal>();
  const [customOpen, setCustomOpen] = useState(false);
  const [customText, setCustomText] = useState('');
  const [customError, setCustomError] = useState<string>();
  const [phase, setPhase] = useState<Phase>({ step: 'idle' });
  const touched = useRef(false);
  const attempt = useRef(0);
  const customRef = useRef<HTMLInputElement>(null);
  const resumeListener = useRef<() => void>(undefined);

  // The last goal comes back preselected, unless the user got there first.
  useEffect(() => {
    let live = true;
    void readLastGoal().then((last) => {
      if (!live || !last || touched.current) return;
      setKind(last.kind);
      setChosen(last);
      if (!isPreset(last)) {
        setCustomOpen(true);
        setCustomText(String(goalValue(last)));
      }
    });
    return () => {
      live = false;
    };
  }, []);

  useEffect(
    () => () => {
      attempt.current += 1; // a late answer must not navigate from a screen that is gone
      if (resumeListener.current) {
        document.removeEventListener('visibilitychange', resumeListener.current);
      }
    },
    [],
  );

  function go(goal: Goal, point: LatLng, startSource: StartSource) {
    const query: LoopQuery = { goal, start: point, startSource };
    void navigate(LOOPS_PATH, { state: query });
  }

  async function locate(goal: Goal) {
    const mine = ++attempt.current;
    setPhase({ step: 'locating' });
    const fix = await getFix(() => geo.currentPosition());
    if (mine !== attempt.current) return;
    if (fix.ok) return go(goal, fix.point, 'gps');
    if (fix.reason === 'off') {
      return setPhase({ step: 'postcode', goal, intro: t.locationOff, locationOff: true });
    }
    setPhase({
      step: 'postcode',
      goal,
      intro: fix.reason === 'refused' ? strings.location.refused : t.unavailable,
    });
  }

  /** Opens the phone's Location settings; coming back retries the fix, unless the user moved on. */
  function openLocationSettings(goal: Goal) {
    const opened = attempt.current;
    const back = () => {
      if (document.visibilityState !== 'visible') return;
      document.removeEventListener('visibilitychange', back);
      resumeListener.current = undefined;
      if (attempt.current === opened) void locate(goal);
    };
    OffleadNative.openLocationSettings().then(
      () => {
        resumeListener.current = back;
        document.addEventListener('visibilitychange', back);
      },
      () => undefined, // no settings screen: the postcode field is still there
    );
  }

  async function begin(goal: Goal) {
    touched.current = true;
    setChosen(goal);
    void saveLastGoal(goal);
    const mine = ++attempt.current;
    const permission = await geo.permission().catch(() => 'prompt' as const);
    if (mine !== attempt.current) return;
    if (permission === 'granted') return void locate(goal);
    // Refused, or "Type a postcode instead" in the intro this session: no second ask.
    if (permission === 'denied' || postcodeStartChosen()) {
      return setPhase({ step: 'postcode', goal, intro: strings.location.refused });
    }
    setPhase({ step: 'explain', goal });
  }

  function chooseKind(next: string) {
    touched.current = true;
    attempt.current += 1;
    setKind(next as GoalKind);
    setCustomOpen(false);
    setCustomError(undefined);
    setPhase({ step: 'idle' });
  }

  function pickPreset(value: number) {
    attempt.current += 1;
    setCustomOpen(false);
    setCustomError(undefined);
    void begin(makeGoal(kind, value));
  }

  function openCustom() {
    touched.current = true;
    attempt.current += 1;
    setPhase({ step: 'idle' });
    setCustomOpen(true);
    setTimeout(() => customRef.current?.focus(), 0);
  }

  function submitCustom(event: FormEvent) {
    event.preventDefault();
    const goal = parseCustom(kind, customText);
    if (!goal) {
      setCustomError(kind === 'time' ? t.customMinutesError : t.customStepsError);
      customRef.current?.focus();
      return;
    }
    setCustomError(undefined);
    void begin(goal);
  }

  const selectedKey = customOpen
    ? 'custom'
    : chosen && chosen.kind === kind && isPreset(chosen)
      ? String(goalValue(chosen))
      : undefined;

  return (
    <Screen className="flex min-h-full flex-col">
      <div className="flex min-h-touch shrink-0 justify-end">
        <Link
          to="/settings"
          aria-label={strings.nav.settings}
          className="flex size-touch items-center justify-center rounded-pill text-text outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid focus-visible:outline-accent"
        >
          <GearSix size={24} weight="regular" aria-hidden />
        </Link>
      </div>
      <HomeMap className="mt-space-2 max-h-[280px] min-h-[160px] flex-1 shrink-0">
        <Teemo pose="idle" size={120} className="absolute bottom-space-2 left-space-2" />
      </HomeMap>
      <h1 className="mt-space-4 font-display text-display-l font-black text-balance [font-size:min(2rem,10vw)] leading-[1.2]">
        {strings.home.greeting(new Date().getHours())}
      </h1>

      <div className="mt-space-4 flex flex-col gap-space-3">
        <Segmented
          aria-label={t.toggleLabel}
          options={KIND_OPTIONS}
          value={kind}
          onChange={chooseKind}
        />
        <ChipGroup aria-label={t.chipsLabel} selectedKeys={selectedKey ? [selectedKey] : []}>
          {presetsFor(kind).map((value) => (
            <Chip
              key={value}
              id={String(value)}
              className="grow"
              aria-label={kind === 'steps' ? t.stepsAria(value) : undefined}
              onPress={() => pickPreset(value)}
            >
              {kind === 'time' ? t.minutes(value) : t.steps(value)}
            </Chip>
          ))}
          <Chip id="custom" className="grow" onPress={openCustom}>
            {t.custom}
          </Chip>
        </ChipGroup>
        {customOpen && (
          <div className="@container">
            <form
              onSubmit={submitCustom}
              noValidate
              className="flex flex-col gap-space-2 @min-[20rem]:flex-row @min-[20rem]:items-start"
            >
              <Field
                className="min-w-0 flex-1"
                label={kind === 'time' ? t.customMinutesLabel : t.customStepsLabel}
                value={customText}
                onChange={(v) => {
                  setCustomText(v);
                  setCustomError(undefined);
                }}
                error={customError}
                inputMode="numeric"
                inputRef={customRef}
              />
              <Button type="submit" className="@min-[20rem]:mt-[1.75rem]">
                {t.customGo}
              </Button>
            </form>
          </div>
        )}
      </div>

      {phase.step === 'idle' && (
        <>
          <Suspense fallback={null}>
            <LastWalk />
          </Suspense>
          <p className="mt-space-3 flex items-start gap-space-3 rounded-lg border border-border-subtle p-space-3 font-body text-body text-text-muted">
            <LockSimple size={24} aria-hidden className="mt-[2px] shrink-0" />
            {strings.home.privacy}
          </p>
        </>
      )}
      <div className="mt-space-4" aria-live="polite">
        {phase.step === 'locating' && (
          <p className="font-body text-body text-text-muted">{t.locating}</p>
        )}
        {phase.step === 'explain' && (
          <LocationExplainer
            onAllow={() => void locate(phase.goal)}
            onPostcode={() =>
              setPhase({ step: 'postcode', goal: phase.goal, intro: strings.location.refused })
            }
          />
        )}
        {phase.step === 'postcode' && (
          <PostcodeEntry
            key={phase.goal.kind + goalValue(phase.goal)}
            intro={phase.intro}
            onPoint={(point) => go(phase.goal, point, 'postcode')}
            onOpenLocationSettings={
              phase.locationOff && Capacitor.isNativePlatform()
                ? () => openLocationSettings(phase.goal)
                : undefined
            }
          />
        )}
      </div>
    </Screen>
  );
}
