// The walk summary (S1, SPEC J3/F6, DESIGN.md section 8 "The summary is the
// card"): the live share card leads, with its draw-in, a heart for the loop and
// "Add a photo" on it; achievement chips under it; "Share to stories" and
// "Save image"; then the off-lead question. Teemo celebrates and confetti
// fires once. The walk was saved as it ended, before this screen.
import { formatDistance, type Walk } from '@offlead/core';
import { Heart } from '@phosphor-icons/react/dist/csr/Heart';
import { X } from '@phosphor-icons/react/dist/csr/X';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Button as AriaButton, ToggleButton } from 'react-aria-components';
import { useNavigate, useParams } from 'react-router';
import { Screen, useDocumentTitle } from '../../app/Screen';
import { isShortWalk } from '../../lib/db/favourites';
import { canAddFavourite } from '../../lib/entitlement/limits';
import { useEntitlement } from '../../lib/entitlement/useEntitlement';
import { loadShareProvider } from '../../lib/platform/share';
import type { ShareProvider } from '../../lib/platform/types';
import { Button } from '../../ui/Button';
import { cx, focusRing } from '../../ui/cx';
import { EmptyState } from '../../ui/EmptyState';
import { usePopOnChange } from '../../ui/motion/pop';
import { Presence } from '../../ui/motion/Presence';
import { Teemo } from '../../ui/teemo/Teemo';
import { onCardFocusRing, ShareComposer, type ComposerNotice } from '../share/ShareComposer';
import type { ShareCardData } from '../share/shareTypes';
import { Confetti } from './Confetti';
import type { Highlight } from './highlights';
import { Highlights } from './HighlightChips';
import { openPaywall } from '../unlock/paywallStore';
import { SummaryNudge } from '../unlock/SummaryNudge';
import { OffLeadQuestion } from './OffLeadQuestion';
import { askForReview } from './review';
import { summaryStrings as t } from './summaryStrings';
import { useWalkSummary } from './useWalkSummary';

type SaveStep = 'idle' | 'confirm';

/** The chips, read from Dexie once the screen is up (after the card has started drawing). */
function useHighlights(walk: Walk | undefined): Highlight[] {
  const [items, setItems] = useState<Highlight[]>([]);
  useEffect(() => {
    if (!walk) return;
    let cancelled = false;
    void (async () => {
      try {
        const [{ db }, { loadHighlights }] = await Promise.all([
          import('../../lib/db/schema'),
          import('./highlights'),
        ]);
        const found = await loadHighlights(db, walk);
        if (!cancelled) setItems(found);
      } catch {
        // No chips is always true: a failed read shows none.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [walk]);
  return items;
}

/** How many walks are saved (this one included), for the Unlock nudge; null until it is read. */
function useSavedWalkCount(walk: Walk | undefined): number | null {
  const [count, setCount] = useState<number | null>(null);
  useEffect(() => {
    if (!walk) return;
    let cancelled = false;
    void (async () => {
      try {
        const { db } = await import('../../lib/db/schema');
        const n = await db.walks.count();
        if (!cancelled) setCount(n);
      } catch {
        // No count, no nudge.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [walk]);
  return count;
}

export function SummaryScreen() {
  useDocumentTitle(t.title);
  const { walkId = '' } = useParams();
  const navigate = useNavigate();
  const { state, save, unsave } = useWalkSummary(walkId);
  const [provider, setProvider] = useState<ShareProvider>();
  const [step, setStep] = useState<SaveStep>('idle');
  const [cardReady, setCardReady] = useState(false);
  const [message, setMessage] = useState<ComposerNotice | null>(null);
  const home = () => navigate('/', { replace: true });
  const confirmHeading = useRef<HTMLHeadingElement>(null);
  const heart = useRef<HTMLButtonElement>(null);
  const heartGlyph = useRef<HTMLSpanElement>(null);
  const wasConfirming = useRef(false);
  const walk = state.status === 'ready' ? state.walk : undefined;
  const saved = state.status === 'ready' && state.saved;
  usePopOnChange(heartGlyph, saved, 0.6);

  useEffect(() => {
    let cancelled = false;
    void loadShareProvider().then((p) => {
      if (!cancelled) setProvider(p);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // The heart is replaced by "Save anyway?" and back: focus follows.
  useEffect(() => {
    if (step === 'confirm') {
      wasConfirming.current = true;
      confirmHeading.current?.focus();
    } else if (wasConfirming.current) {
      wasConfirming.current = false;
      heart.current?.focus();
    }
  }, [step]);

  const segments = state.status === 'ready' ? state.segments : undefined;
  const data = useMemo<ShareCardData | undefined>(
    () =>
      walk && segments
        ? {
            startedAt: walk.startedAt,
            durationSec: walk.durationSec,
            distanceM: walk.distanceM,
            stepsEst: walk.stepsEst,
            greenShare: walk.greenShare,
            line: segments.flat(),
          }
        : undefined,
    [walk, segments],
  );
  const highlights = useHighlights(walk);
  const savedWalks = useSavedWalkCount(walk);
  const { unlocked } = useEntitlement();
  const durationSec = walk?.durationSec;
  useEffect(() => {
    if (cardReady && durationSec !== undefined) askForReview(durationSec);
  }, [cardReady, durationSec]);

  if (state.status === 'loading' || (state.status === 'ready' && !provider)) {
    return (
      <Screen as="main" insetTop>
        <p role="status" className="text-body text-text-muted">
          {t.loading}
        </p>
      </Screen>
    );
  }
  if (state.status === 'missing' || !walk || !data) {
    return (
      <Screen as="main" insetTop>
        <EmptyState
          as="h1"
          title={t.missingTitle}
          body={t.missingBody}
          pose="oops"
          action={<Button onPress={home}>{t.missingAction}</Button>}
        />
      </Screen>
    );
  }

  const { units } = state;
  const canSave = Boolean(walk.loopId);
  const minutes = Math.max(0, Math.round(walk.durationSec / 60));
  const distance = formatDistance(walk.distanceM, units, { nbsp: true });

  const failed: ComposerNotice = { kind: 'error', text: t.saveFailed };
  const doSave = async () => {
    setStep('idle');
    setMessage((await save()) ? { kind: 'saved', text: t.saved } : failed);
  };
  const onHeart = async () => {
    if (saved) {
      setMessage((await unsave()) ? { kind: 'saved', text: t.removed } : failed);
      return;
    }
    // Three favourites are free; the fourth opens Offlead Unlock instead of saving.
    if (!unlocked) {
      const { db } = await import('../../lib/db/schema');
      if (!canAddFavourite(await db.favourites.count(), unlocked)) {
        openPaywall('places');
        return;
      }
    }
    if (isShortWalk(walk.durationSec) && step === 'idle') {
      setStep('confirm');
      return;
    }
    await doSave();
  };

  const heartButton = canSave && (
    <ToggleButton
      ref={heart}
      aria-label={t.save}
      isSelected={saved}
      onChange={() => void onHeart()}
      data-testid="heart"
      className={cx(
        'ol-press flex size-touch cursor-pointer items-center justify-center rounded-pill',
        'bg-[color-mix(in_srgb,var(--ol-share-scrim)_40%,transparent)] text-[var(--ol-share-ink)]',
        onCardFocusRing,
      )}
    >
      <span ref={heartGlyph} className="flex">
        <Heart aria-hidden size={24} weight={saved ? 'fill' : 'regular'} />
      </span>
    </ToggleButton>
  );

  return (
    <Screen as="main" insetTop className="flex flex-col gap-space-4">
      <Confetti fire />
      {/* With large text the words wrap under Teemo (their 12rem grows with the text) rather
          than shrink to a narrow column beside him. */}
      <header className="relative flex flex-wrap items-center gap-x-space-3 gap-y-space-2 pr-space-6">
        <Teemo pose="celebrate" size={72} />
        <div className="min-w-[min(12rem,100%)] flex-1">
          <h1 className="font-display text-display-l font-black">{t.heading}</h1>
          <p className="text-body text-text-muted">{t.line(minutes, distance)}</p>
        </div>
        <AriaButton
          aria-label={t.close}
          onPress={home}
          data-testid="close"
          className={cx(
            'ol-press absolute -top-space-1 -right-space-2 flex size-touch cursor-pointer items-center justify-center rounded-pill bg-transparent text-text',
            'hov:bg-surface',
            focusRing,
          )}
        >
          <X aria-hidden size={24} />
        </AriaButton>
      </header>

      <ShareComposer
        data={data}
        units={units}
        share={provider}
        intro
        onCardReady={() => setCardReady(true)}
        cardOverlay={heartButton}
        message={message}
      >
        {/* One box with no gap of its own: what opens inside it carries its own space. */}
        <div className="flex flex-col">
          <Presence show={step === 'confirm'} grow>
            <div className="pb-space-3">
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
                  <Button variant="secondary" onPress={() => void doSave()}>
                    {t.saveAnyway}
                  </Button>
                  <Button variant="quiet" onPress={() => setStep('idle')}>
                    {t.notNow}
                  </Button>
                </div>
              </div>
            </div>
          </Presence>
          <Highlights items={highlights} show={cardReady} />
          <p className="text-center text-small text-text-muted" data-testid="stats-line">
            {t.statsLine(walk.parksPassed.length)}
          </p>
        </div>
      </ShareComposer>

      {/* Below Save image, so the nudge never pushes the main action down (X1, finding 9). */}
      {cardReady && savedWalks !== null && <SummaryNudge finishedWalks={savedWalks} />}

      <OffLeadQuestion parkIds={walk.parksPassed} />
    </Screen>
  );
}
