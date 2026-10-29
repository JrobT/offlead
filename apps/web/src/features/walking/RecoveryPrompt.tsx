import { filterTrack, formatDistance, type Loop, type Walk } from '@offlead/core';
import { useMemo, useState } from 'react';
import { Heading } from 'react-aria-components';
import { Screen, useDocumentTitle } from '../../app/Screen';
import { db } from '../../lib/db/schema';
import { deleteWalk, readWalk } from '../../lib/db/walks';
import { geo } from '../../lib/platform/geo';
import { useSettings } from '../../lib/settings';
import { Button } from '../../ui/Button';
import { finishWalk } from '../summary/finishWalk';
import { ConfirmDialog } from './ConfirmDialog';
import { markWalkDeleted } from './draftHints';
import { recoverJournals } from './recovery';
import { walkingStrings } from './walkingStrings';

export interface RecoveryPromptProps {
  draft: Walk;
  loop: Loop | null;
  onResume: () => void;
  /** The draft was saved as a finished walk (go to its summary). */
  onSaved: (walkId: string) => void;
  /** The draft was deleted. */
  onDiscarded: () => void;
}

const timeFormat = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' });

/**
 * "Resume or save your walk?": a walk was recording when the page went away
 * (a reload, or Android killed the app). The walk's raw fixes are all still
 * in Dexie; Resume carries on recording into the same walk, Save finishes it as
 * it is, and Delete (after a confirmation) throws it away.
 */
export function RecoveryPrompt({
  draft,
  loop,
  onResume,
  onSaved,
  onDiscarded,
}: RecoveryPromptProps) {
  const t = walkingStrings.recovery;
  useDocumentTitle(t.title);
  const { settings } = useSettings();
  const [busy, setBusy] = useState<'save' | 'discard' | null>(null);
  const [failed, setFailed] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const distanceM = useMemo(() => filterTrack(draft.track).distanceM, [draft.track]);
  const distance = formatDistance(distanceM, settings?.units ?? 'km');

  async function save() {
    setBusy('save');
    setFailed(false);
    try {
      // On Android the service may have kept recording since the prompt opened:
      // fold the journal again so the saved walk has every fix.
      await recoverJournals(db, geo.journal).catch(() => undefined);
      const latest = (await readWalk(db, draft.id)) ?? draft;
      // The walk ended when its last fix was taken, not when the walker came back to the app.
      const endedAt = Math.max(latest.track.at(-1)?.t ?? 0, latest.startedAt);
      await finishWalk(draft.id, endedAt);
      await geo.journal.clear(draft.id).catch(() => {});
      onSaved(draft.id);
    } catch (error) {
      console.warn('[walking] could not save the recovered walk', error);
      setFailed(true);
      setBusy(null);
    }
  }

  async function discard() {
    setConfirming(false);
    setBusy('discard');
    setFailed(false);
    try {
      // A tombstone first: if the journal can't be cleared now, the next launch deletes it.
      markWalkDeleted(draft.id);
      await deleteWalk(db, draft.id);
      await geo.journal.clear(draft.id).catch(() => {});
      onDiscarded();
    } catch (error) {
      console.warn('[walking] could not delete the walk', error);
      setFailed(true);
      setBusy(null);
    }
  }

  return (
    <main
      data-testid="recovery-prompt"
      data-walk-id={draft.id}
      className="min-h-dvh bg-bg text-text"
    >
      <Screen insetTop className="flex flex-col gap-space-3">
        <Heading level={1} className="m-0 font-display text-display-l font-black">
          {t.title}
        </Heading>
        <p className="m-0 text-body">{t.body(timeFormat.format(draft.startedAt), distance)}</p>
        {loop && <p className="m-0 text-small text-text-muted">{loop.autoName}</p>}
        {failed && (
          <p role="alert" className="m-0 text-body text-error">
            {t.failed}
          </p>
        )}
        <div className="mt-space-2 flex flex-col gap-space-2">
          <Button onPress={onResume} isDisabled={busy !== null}>
            {t.resume}
          </Button>
          <Button variant="secondary" onPress={() => void save()} isLoading={busy === 'save'}>
            {t.save}
          </Button>
          <Button variant="quiet" onPress={() => setConfirming(true)} isDisabled={busy !== null}>
            {t.discard}
          </Button>
        </div>
      </Screen>
      <ConfirmDialog
        isOpen={confirming}
        onOpenChange={setConfirming}
        title={t.discardTitle}
        body={t.discardBody}
        keepLabel={t.discardKeep}
        confirmLabel={t.discardConfirm}
        onConfirm={() => void discard()}
      />
    </main>
  );
}
