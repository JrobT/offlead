// The walk summary (SPEC J3, F6): stats count up over 600 ms, Teemo celebrates,
// confetti fires once. Reduced motion: static values, no confetti.
import { formatDistance, NO_VALUE } from '@offlead/core';
import { motion, useReducedMotion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { Screen, useDocumentTitle } from '../../app/Screen';
import { Button } from '../../ui/Button';
import { EmptyState } from '../../ui/EmptyState';
import { TeemoSlot } from '../../ui/TeemoSlot';
import { isShortWalk } from '../../lib/db/favourites';
import { formatTimeParts } from '../share/cardText';
import { ShareWalk } from '../share/ShareWalk';
import { Confetti } from './Confetti';
import { OffLeadQuestion } from './OffLeadQuestion';
import { RoutePreview } from './RoutePreview';
import { summaryStrings as t } from './summaryStrings';
import { useCountUp } from './useCountUp';
import { useWalkSummary } from './useWalkSummary';

const NBSP = String.fromCharCode(0xa0);

type SaveStep = 'idle' | 'confirm';

export function SummaryScreen() {
  useDocumentTitle(t.title);
  const { walkId = '' } = useParams();
  const navigate = useNavigate();
  const { state, save, saveError } = useWalkSummary(walkId);
  const ready = state.status === 'ready';
  const progress = useCountUp(ready);
  const reduced = useReducedMotion();
  const [step, setStep] = useState<SaveStep>('idle');
  const home = () => navigate('/', { replace: true });
  const confirmHeading = useRef<HTMLHeadingElement>(null);
  const saveButton = useRef<HTMLButtonElement>(null);
  const wasConfirming = useRef(false);
  // The control that was pressed is replaced (Save loop -> "Save anyway?" ->
  // Save loop), so move focus to its replacement rather than let it fall to body.
  useEffect(() => {
    if (step === 'confirm') {
      wasConfirming.current = true;
      confirmHeading.current?.focus();
    } else if (wasConfirming.current) {
      wasConfirming.current = false;
      saveButton.current?.focus();
    }
  }, [step]);

  if (state.status === 'loading') {
    return (
      <Screen as="main" insetTop>
        <p role="status" className="text-body text-text-muted">
          {t.loading}
        </p>
      </Screen>
    );
  }
  if (state.status === 'missing') {
    return (
      <Screen as="main" insetTop>
        <EmptyState
          as="h1"
          title={t.missingTitle}
          body={t.missingBody}
          action={<Button onPress={home}>{t.missingAction}</Button>}
        />
      </Screen>
    );
  }

  const { walk, units, saved, segments } = state;
  const canSave = Boolean(walk.loopId);
  const minutes = Math.max(0, Math.round(walk.durationSec / 60));
  const distance = (m: number) => formatDistance(m, units, { nbsp: true });
  const time = (sec: number) =>
    formatTimeParts(sec)
      .map((p) => [p.value, p.unit].join(NBSP))
      .join(' ');
  const count = (n: number) => String(Math.round(n * progress));
  // 0% green means "not measured" (a free walk; see finishWalk.ts).
  const green = (g: number, p = progress) => (g > 0 ? `${Math.round(g * p * 100)}%` : NO_VALUE);

  const stats: { id: string; label: string; shown: string; final: string }[] = [
    {
      id: 'distance',
      label: t.stats.distance,
      shown: distance(walk.distanceM * progress),
      final: distance(walk.distanceM),
    },
    {
      id: 'steps',
      label: t.stats.steps,
      shown: Math.round(walk.stepsEst * progress).toLocaleString('en-GB'),
      final: walk.stepsEst.toLocaleString('en-GB'),
    },
    {
      id: 'green',
      label: t.stats.green,
      shown: green(walk.greenShare),
      final: green(walk.greenShare, 1),
    },
    {
      id: 'parks',
      label: t.stats.parks,
      shown: count(walk.parksPassed.length),
      final: String(walk.parksPassed.length),
    },
    {
      id: 'new-parks',
      label: t.stats.newParks,
      shown: count(walk.newParks.length),
      final: String(walk.newParks.length),
    },
  ];

  const onSave = async () => {
    if (isShortWalk(walk.durationSec) && step === 'idle') {
      setStep('confirm');
      return;
    }
    setStep('idle');
    await save();
  };

  return (
    <Screen as="main" insetTop className="flex flex-col gap-space-4">
      <Confetti fire />
      <header className="flex items-center gap-space-3">
        <motion.div
          initial={false}
          animate={reduced ? undefined : { y: [0, -18, 0] }}
          transition={{ type: 'spring', stiffness: 400, damping: 22 }}
        >
          <TeemoSlot size={96} />
        </motion.div>
        <div>
          <h1 className="font-display text-display-l font-black">{t.heading}</h1>
          <p className="text-body text-text-muted">{t.line(minutes, distance(walk.distanceM))}</p>
        </div>
      </header>

      <section aria-label={t.statsLabel} className="flex flex-col gap-space-3">
        <div className="rounded-lg bg-surface p-space-3">
          <p className="text-caption font-semibold text-text-muted">{t.stats.time}</p>
          <Value
            id="time"
            shown={time(walk.durationSec * progress)}
            final={time(walk.durationSec)}
            className="font-display text-display-xl font-black"
          />
        </div>
        <dl className="m-0 grid grid-cols-2 gap-space-2">
          {stats.map((s) => (
            <div key={s.id} className="rounded-lg bg-surface p-space-3">
              <dt className="text-caption font-semibold text-text-muted">{s.label}</dt>
              <dd className="m-0">
                <Value
                  id={s.id}
                  shown={s.shown}
                  final={s.final}
                  className="font-display text-title font-extrabold"
                />
              </dd>
            </div>
          ))}
        </dl>
      </section>

      <RoutePreview segments={segments} />

      <OffLeadQuestion parkIds={walk.parksPassed} />

      <ShareWalk walk={walk} units={units} segments={segments} />

      <div className="flex flex-col gap-space-2">
        {step === 'confirm' ? (
          <div
            role="group"
            aria-labelledby="save-anyway-title"
            className="flex flex-col gap-space-2 rounded-lg bg-surface p-space-3"
          >
            <h2
              id="save-anyway-title"
              ref={confirmHeading}
              tabIndex={-1}
              className="font-display text-subtitle font-extrabold outline-none"
            >
              {t.saveAnywayTitle}
            </h2>
            <p className="text-body text-text-muted">{t.saveAnywayBody}</p>
            <div className="flex flex-wrap gap-space-2">
              <Button onPress={() => void onSave()}>{t.saveAnyway}</Button>
              <Button variant="quiet" onPress={() => setStep('idle')}>
                {t.notNow}
              </Button>
            </div>
          </div>
        ) : (
          canSave && (
            // aria-disabled, not disabled: a disabled button drops focus, and
            // "Saved" stays readable at full contrast.
            <Button
              ref={saveButton}
              variant={saved ? 'secondary' : 'primary'}
              aria-disabled={saved || undefined}
              onPress={saved ? undefined : () => void onSave()}
            >
              {saved ? t.savedButton : t.save}
            </Button>
          )
        )}
        <p role="status" className="min-h-6 text-body text-text-muted">
          {saved ? t.saved : saveError ? t.saveFailed : ''}
        </p>
        <Button variant={canSave ? 'quiet' : 'primary'} onPress={home}>
          {t.done}
        </Button>
      </div>
    </Screen>
  );
}

/**
 * A stat value. The animated text is hidden from screen readers, which read
 * the final value once instead of every step of the count.
 */
function Value({
  id,
  shown,
  final,
  className,
}: {
  id: string;
  shown: string;
  final: string;
  className: string;
}) {
  return (
    <p className={className}>
      <span aria-hidden="true" data-testid={`stat-${id}`}>
        {shown}
      </span>
      <span className="sr-only">{final}</span>
    </p>
  );
}
