import { useId } from 'react';
import { Dialog, Heading, Modal, ModalOverlay } from 'react-aria-components';
import { Button } from '../../ui/Button';

export interface ConfirmDialogProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  body: string;
  /** The safe choice: closes the dialog. */
  keepLabel: string;
  confirmLabel: string;
  onConfirm: () => void;
}

/** A small alert dialog on a dimmed screen: focus is trapped, Escape keeps. */
export function ConfirmDialog({
  isOpen,
  onOpenChange,
  title,
  body,
  keepLabel,
  confirmLabel,
  onConfirm,
}: ConfirmDialogProps) {
  const bodyId = useId();
  return (
    <ModalOverlay
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      isDismissable
      className="ol-scrim fixed inset-0 z-50 flex items-end justify-center bg-text/40 p-space-3 pb-[max(var(--ol-space-3),var(--ol-inset-bottom))] min-[600px]:items-center"
    >
      <Modal className="ol-dialog w-full max-w-[420px]">
        <Dialog
          role="alertdialog"
          aria-label={title}
          aria-describedby={bodyId}
          data-testid="confirm-dialog"
          className="flex flex-col gap-space-3 rounded-lg bg-bg p-space-4 text-text shadow-sheet outline-none"
        >
          <Heading slot="title" className="m-0 font-display text-subtitle font-extrabold">
            {title}
          </Heading>
          <p id={bodyId} className="m-0 text-body">
            {body}
          </p>
          <div className="flex flex-col gap-space-2">
            {/* The safe choice takes focus, so Enter cannot end the walk by accident (M8). */}
            <Button
              // eslint-disable-next-line jsx-a11y/no-autofocus
              autoFocus
              onPress={() => {
                onOpenChange(false);
              }}
            >
              {keepLabel}
            </Button>
            <Button
              variant="secondary"
              onPress={() => {
                onOpenChange(false);
                onConfirm();
              }}
            >
              {confirmLabel}
            </Button>
          </div>
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}
