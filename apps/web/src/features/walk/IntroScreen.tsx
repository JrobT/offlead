import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { Screen, useDocumentTitle } from '../../app/Screen';
import { geo } from '../../lib/platform/geo';
import { strings } from '../../strings';
import { Button } from '../../ui/Button';
import { cx } from '../../ui/cx';
import { Teemo } from '../../ui/teemo/Teemo';
import { HomeMap, type HomeMapVariant } from './HomeMap';
import { choosePostcodeStart, markIntroSeen } from './intro';
import { LocationExplainer } from './StartPoint';

const t = strings.intro;
/** How often the intro checks whether the location prompt has been answered. */
const ANSWER_POLL_MS = 250;

interface Step {
  map: HomeMapVariant;
  teemo: false | 'idle' | 'sniff';
}

const STEPS: readonly Step[] = [
  // Step 1 sniffs, so it is not Home's picture again (X3, finding 19).
  { map: 'loop', teemo: 'sniff' },
  { map: 'square', teemo: false },
  { map: 'start', teemo: 'idle' },
];

const headingClass =
  'font-display text-title font-black text-balance outline-none min-[480px]:text-display-l';

/**
 * The first-run intro (SPEC J1 step 1, DESIGN.md §9, T34): what Offlead does, the privacy line
 * (decision 67), then the location explainer, so the system prompt comes with its reason.
 * Skippable on every step and shown once: finishing or skipping sets the flag, then Walk.
 * Full screen, outside the tab bar.
 */
export function IntroScreen() {
  useDocumentTitle(strings.appName);
  const navigate = useNavigate();
  const [index, setIndex] = useState(0);
  const [asking, setAsking] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const moved = useRef(false);
  const live = useRef(true);
  const step = STEPS[index]!;
  const last = index === STEPS.length - 1;

  useEffect(() => {
    live.current = true; // StrictMode mounts twice: the second mount must count as live
    return () => {
      live.current = false;
    };
  }, []);

  // A new step is announced by moving focus to its heading (not on the first one: the page
  // has only just opened, and RouteFocus looks after arrivals).
  useEffect(() => {
    if (!moved.current) return;
    headingRef.current?.focus({ preventScroll: true });
  }, [index]);

  function finish() {
    markIntroSeen();
    void navigate('/', { replace: true });
  }

  function next() {
    moved.current = true;
    setIndex((i) => Math.min(i + 1, STEPS.length - 1));
  }

  /** Resolves once the walker has answered the prompt (or the screen has gone). */
  async function answered() {
    while (live.current) {
      await new Promise((resolve) => setTimeout(resolve, ANSWER_POLL_MS));
      if ((await geo.permission().catch(() => 'prompt')) !== 'prompt') return;
    }
  }

  async function allow() {
    setAsking(true);
    // Whatever the answer, Walk takes it from here: granted goes straight to a fix after a
    // chip, refused opens the postcode field. A browser only prompts while it looks for a
    // position, which can take a while after a yes, so the answer itself is enough to go on.
    await Promise.race([geo.requestPermission().catch(() => undefined), answered()]);
    if (live.current) finish();
  }

  const titles = [t.whatTitle, t.privacyTitle, strings.goal.explainerTitle];
  const heading = (
    <h1
      ref={headingRef}
      id={last ? 'goal-explainer' : undefined}
      tabIndex={-1}
      className={headingClass}
    >
      {titles[index]}
    </h1>
  );

  return (
    <div className="flex h-dvh flex-col bg-bg text-text">
      <Screen
        as="main"
        insetTop
        className="relative flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto"
      >
        <div className="flex min-h-touch shrink-0 items-center justify-between gap-space-3">
          <p className="flex items-center gap-space-2" data-testid="intro-step">
            <span className="sr-only">{t.step(index + 1, STEPS.length)}</span>
            {STEPS.map((_, i) => (
              <span
                key={i}
                aria-hidden="true"
                className={cx(
                  // The current step's dot morphs from 8 to 24 px on spring-glide, like the loop
                  // carousel's (DESIGN.md §5); under reduced motion it changes at once.
                  'h-space-2 rounded-pill',
                  '[transition:width_var(--ol-spring-glide),background-color_var(--ol-dur-instant)_var(--ol-ease-out)] motion-reduce:[transition:none]',
                  i === index ? 'w-space-4 bg-primary' : 'w-space-2 bg-border-strong',
                )}
              />
            ))}
          </p>
          <Button variant="quiet" onPress={finish}>
            {t.skip}
          </Button>
        </div>

        <div
          key={index}
          data-testid="intro-body"
          // A new step slides 24 px in from the right and fades over dur-screen (DESIGN.md §5,
          // screens); reduced motion fades over dur-reduced.
          className="flex min-h-0 flex-1 flex-col animate-[ol-enter_var(--ol-dur-screen)_var(--ol-ease-out)_both] motion-reduce:animate-[ol-fade_var(--ol-dur-reduced)_linear_both]"
        >
          <HomeMap
            variant={step.map}
            className="mt-space-2 max-h-[440px] min-h-[176px] flex-[2] shrink-0"
          >
            {step.teemo && (
              <Teemo
                pose={step.teemo}
                size={120}
                className="absolute bottom-space-2 left-space-2"
              />
            )}
          </HomeMap>

          <div className="mt-space-4 flex flex-1 flex-col gap-space-4">
            {last ? (
              <LocationExplainer
                className="flex-1"
                heading={heading}
                busy={asking}
                onAllow={() => void allow()}
                onPostcode={() => {
                  choosePostcodeStart();
                  finish();
                }}
              />
            ) : (
              <>
                <div className="flex flex-col gap-space-2">
                  {heading}
                  <p className="font-body text-body text-text-muted">
                    {index === 0 ? t.whatBody : t.privacyBody}
                  </p>
                </div>
                {/* Pinned to the bottom, under the thumb, whatever the height. */}
                <Button className="mt-auto" onPress={next}>
                  {t.next}
                </Button>
              </>
            )}
          </div>
        </div>
        {/* The gesture bar's inset (edge-to-edge on Android); 0 in a browser. */}
        <div aria-hidden="true" className="h-[var(--ol-inset-bottom)] shrink-0" />
      </Screen>
    </div>
  );
}
