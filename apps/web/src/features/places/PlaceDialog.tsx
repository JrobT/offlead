import { cleanPlaceLabel, type Place } from '@offlead/core';
import { useId, useState, type FormEvent } from 'react';
import {
  Dialog,
  Heading,
  Input,
  Label,
  Modal,
  ModalOverlay,
  TextField,
} from 'react-aria-components';
import { deletePlace, renamePlace, savePlace } from '../../lib/places';
import { LockChip } from '../unlock/LockChip';
import { Button } from '../../ui/Button';
import { Chip } from '../../ui/Chip';
import { cx, focusRing } from '../../ui/cx';
import { useHeld } from '../../ui/useHeld';
import { placeStrings } from './placeStrings';

const t = placeStrings.dialog;

/** What the dialog is for: a new place at a spot, or one the walker already has. */
export type PlaceTarget =
  { kind: 'new'; lat: number; lng: number } | { kind: 'edit'; place: Place };

export type PlaceOutcome = 'saved' | 'updated' | 'deleted';

export interface PlaceDialogProps {
  target: PlaceTarget | null;
  onClose: () => void;
  /** The place was saved, changed or deleted (the dialog has asked to close). */
  onDone?: (outcome: PlaceOutcome) => void;
  /** The free version already has its places (Offlead Unlock): a new place is not saved. */
  locked?: boolean;
  /** Whether a locked dialog offers the Unlock chip (false while a walk is recording). */
  upsell?: boolean;
}

/**
 * Add a place, or change or delete one: a label (the walker's own words, with three ideas one
 * tap away) and Save. It sits at the top of the screen, not the bottom, so the phone's keyboard
 * never covers it. Deleting asks once more, inside the dialog. Nothing leaves the phone.
 */
export function PlaceDialog({ target, onClose, onDone, locked, upsell = true }: PlaceDialogProps) {
  // The form stays as it was while the dialog leaves (M2), after the target has been cleared.
  const shown = useHeld(target);
  return (
    <ModalOverlay
      isOpen={target !== null}
      onOpenChange={(open) => !open && onClose()}
      isDismissable
      className="ol-scrim fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-text/40 p-space-3 pt-[max(var(--ol-space-3),var(--ol-inset-top))]"
    >
      <Modal className="ol-dialog my-auto w-full max-w-[420px]">
        {shown && (
          <PlaceForm
            key={shown.kind === 'edit' ? shown.place.id : 'new'}
            target={shown}
            onClose={onClose}
            onDone={onDone}
            locked={locked}
            upsell={upsell}
          />
        )}
      </Modal>
    </ModalOverlay>
  );
}

function PlaceForm({
  target,
  onClose,
  onDone,
  locked,
  upsell,
}: Required<Pick<PlaceDialogProps, 'onClose'>> &
  Pick<PlaceDialogProps, 'onDone'> & { target: PlaceTarget; locked?: boolean; upsell?: boolean }) {
  const editing = target.kind === 'edit';
  // Only saving a new place is locked: a place already saved can still be renamed or deleted.
  const newLocked = Boolean(locked) && !editing;
  const [label, setLabel] = useState(editing ? target.place.label : '');
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const errorId = useId();

  async function run(work: () => Promise<PlaceOutcome | 'error' | 'full' | 'invalid'>) {
    if (busy) return;
    if (newLocked) {
      setError(placeStrings.dialog.locked);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await work();
      if (result === 'error') setError(t.failed);
      else if (result === 'full') setError(t.full);
      else if (result === 'invalid') setError(t.empty);
      else {
        onClose();
        onDone?.(result);
      }
    } catch {
      setError(t.failed);
    } finally {
      setBusy(false);
    }
  }

  function save(event?: FormEvent) {
    event?.preventDefault();
    if (!cleanPlaceLabel(label)) {
      setError(t.empty);
      return;
    }
    void run(async () => {
      if (target.kind === 'edit') {
        return (await renamePlace(target.place.id, label)) ? 'updated' : 'error';
      }
      const result = await savePlace({ lat: target.lat, lng: target.lng, label });
      return result.status === 'added' ? 'saved' : result.status;
    });
  }

  const remove = () =>
    run(async () => {
      if (target.kind !== 'edit') return 'error';
      await deletePlace(target.place.id);
      return 'deleted';
    });

  return (
    <Dialog
      aria-label={editing ? t.editTitle : t.addTitle}
      data-testid="place-dialog"
      className="flex flex-col gap-space-3 rounded-lg bg-bg p-space-4 text-text shadow-sheet outline-none"
    >
      <Heading slot="title" className="m-0 font-display text-subtitle font-extrabold">
        {editing ? t.editTitle : t.addTitle}
      </Heading>
      <p className="m-0 text-small text-text-muted">{t.privacy}</p>

      <form onSubmit={save} noValidate className="flex flex-col gap-space-3">
        <TextField
          value={label}
          onChange={(value) => {
            setLabel(value);
            setError(null);
          }}
          isInvalid={error === t.empty}
          className="flex flex-col gap-space-1"
        >
          <Label className="font-body text-small font-semibold text-text-muted">
            {t.labelLabel}
          </Label>
          <Input
            placeholder={t.placeholder}
            maxLength={t.max}
            autoComplete="off"
            autoCapitalize="sentences"
            enterKeyHint="done"
            aria-describedby={error ? errorId : undefined}
            data-testid="place-label"
            className={cx(
              'min-h-control w-full rounded-md bg-bg px-space-3 font-body text-body text-text',
              'border-[1.5px] border-border-strong placeholder:text-text-muted',
              'hov:border-text-muted data-[focused]:border-primary data-[invalid]:border-error',
              focusRing,
            )}
          />
        </TextField>

        <div
          role="group"
          aria-label={placeStrings.presetsLabel}
          className="flex flex-wrap gap-space-2"
        >
          {placeStrings.presets.map((preset) => (
            <Chip
              key={preset}
              isSelected={cleanPlaceLabel(label) === preset}
              onChange={() => {
                setLabel(preset);
                setError(null);
              }}
            >
              {preset}
            </Chip>
          ))}
        </div>

        <p
          id={errorId}
          role="alert"
          className="m-0 text-small text-error not-empty:min-h-[1.25rem]"
        >
          {error ?? ''}
        </p>

        {confirming ? (
          <div
            key="confirm"
            className="flex flex-col gap-space-2"
            data-testid="place-delete-confirm"
          >
            <p className="m-0 text-body font-semibold">{t.confirmDelete}</p>
            <Button
              // eslint-disable-next-line jsx-a11y/no-autofocus
              autoFocus
              onPress={() => setConfirming(false)}
            >
              {t.keep}
            </Button>
            <Button variant="secondary" isDisabled={busy} onPress={() => void remove()}>
              {t.delete}
            </Button>
          </div>
        ) : (
          <div key="actions" className="flex flex-col gap-space-2">
            {newLocked ? (
              <div className="flex items-center gap-space-2">
                <span className="font-body text-body text-text-muted">
                  {placeStrings.dialog.locked}
                </span>
                {upsell && <LockChip feature="places" />}
              </div>
            ) : (
              <>
                <Button type="submit" isDisabled={busy}>
                  {t.save}
                </Button>
                {editing && (
                  <Button variant="secondary" onPress={() => setConfirming(true)}>
                    {t.delete}
                  </Button>
                )}
              </>
            )}
            <Button variant="quiet" onPress={onClose}>
              {t.cancel}
            </Button>
          </div>
        )}
      </form>
    </Dialog>
  );
}
