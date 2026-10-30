import { Dialog, Heading, Modal, ModalOverlay } from 'react-aria-components';
import { Button } from '../../ui/Button';
import { historyStrings } from './historyStrings';

const t = historyStrings.confirmDelete;

/** "Delete this walk?" with Delete walk / Keep walk. Keep is the way out. */
export function DeleteWalkDialog({
  isOpen,
  onOpenChange,
  onConfirm,
}: {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
}) {
  return (
    <ModalOverlay
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      isDismissable
      className="ol-scrim fixed inset-0 z-50 flex items-end justify-center bg-text/40 p-space-3 min-[600px]:items-center"
    >
      <Modal className="ol-dialog w-full max-w-[420px] rounded-lg bg-bg p-space-4 text-text">
        <Dialog
          role="alertdialog"
          aria-describedby="delete-walk-body"
          className="flex flex-col gap-space-3 outline-none"
        >
          <Heading slot="title" className="m-0 font-display text-subtitle font-extrabold">
            {t.title}
          </Heading>
          <p id="delete-walk-body" className="m-0 text-body text-text-muted">
            {t.body}
          </p>
          <div className="flex flex-wrap gap-space-2">
            <Button onPress={onConfirm}>{t.confirm}</Button>
            {/* The safe choice takes focus, so Enter cannot delete by accident. */}
            {/* eslint-disable-next-line jsx-a11y/no-autofocus */}
            <Button variant="quiet" autoFocus onPress={() => onOpenChange(false)}>
              {t.cancel}
            </Button>
          </div>
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}
