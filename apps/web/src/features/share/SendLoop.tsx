import { PaperPlaneTilt } from '@phosphor-icons/react/dist/csr/PaperPlaneTilt';
import { formatDistance, type Loop, type Units } from '@offlead/core';
import { useState } from 'react';
import { Dialog, DialogTrigger, Heading, Modal, ModalOverlay } from 'react-aria-components';
import { Button } from '../../ui/Button';
import { isLocked } from '../../lib/entitlement/limits';
import { useEntitlement } from '../../lib/entitlement/useEntitlement';
import { LockChip } from '../unlock/LockChip';
import { openPaywall } from '../unlock/paywallStore';
import { cx } from '../../ui/cx';
import { buildLoopLink } from './loopLink';
import { loopLinkStrings } from './loopLinkStrings';
import { linkOrigin, sendLoopLink, type SendResult } from './sendLoopLink';

export interface SendLoopProps {
  loop: Loop;
  units: Units;
  className?: string;
}

/**
 * "Send this loop": a link with the loop's line in its fragment, so no server is involved. The
 * loop can start near the sender's home, so a small dialog says what the link shows first, and
 * the share sheet only opens on "Send link". The dialog sits over the screen, so it is whole at
 * any snap of the sheet and any text size. Where there is no share sheet the link is copied, and
 * when even that fails it is shown to copy by hand. Mount it with `key={loop.id}`.
 */
export function SendLoop({ loop, units, className }: SendLoopProps) {
  const t = loopLinkStrings.send;
  const { unlocked } = useEntitlement();
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<SendResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState('');
  const linkLocked = isLocked('loop-link', unlocked);

  function onOpenChange(next: boolean) {
    setOpen(next);
    if (next) setResult(null);
  }

  async function send() {
    setBusy(true);
    const url = buildLoopLink(loop, linkOrigin());
    setLink(url);
    const outcome = await sendLoopLink({
      url,
      title: t.title,
      text: t.text(formatDistance(loop.distanceM, units)),
    });
    setBusy(false);
    setResult(outcome);
    // The sheet took it, or the person closed the sheet: either way there is nothing left to say.
    if (outcome === 'shared') setOpen(false);
  }

  // The free version: the button and a lock chip open the paywall, not the dialog (so the paywall
  // is never stacked on a second modal).
  if (linkLocked) {
    return (
      <div className={cx('flex items-center justify-center gap-space-2', className)}>
        <Button
          variant="quiet"
          data-testid="send-loop"
          className="gap-space-2"
          onPress={() => openPaywall('loop-link')}
        >
          <PaperPlaneTilt size={20} weight="regular" aria-hidden />
          {t.open}
        </Button>
        <LockChip feature="loop-link" />
      </div>
    );
  }

  return (
    <div className={className}>
      <DialogTrigger isOpen={open} onOpenChange={onOpenChange}>
        <Button variant="quiet" data-testid="send-loop" className="gap-space-2">
          <PaperPlaneTilt size={20} weight="regular" aria-hidden />
          {t.open}
        </Button>
        <ModalOverlay
          isDismissable
          className="ol-scrim fixed inset-0 z-50 flex items-end justify-center bg-text/40 p-space-3 pb-[max(var(--ol-space-3),var(--ol-inset-bottom))] min-[600px]:items-center"
        >
          <Modal className="ol-dialog max-h-full w-full max-w-[420px] overflow-y-auto rounded-lg">
            <Dialog
              aria-label={t.open}
              data-testid="send-loop-panel"
              className="flex flex-col gap-space-3 rounded-lg bg-bg p-space-4 text-text shadow-sheet outline-none"
            >
              <Heading slot="title" className="m-0 font-display text-subtitle font-extrabold">
                {t.open}
              </Heading>
              <p data-testid="send-loop-privacy" className="m-0 text-body">
                {t.privacy}
              </p>
              <div role="status" data-testid="send-loop-status" className="text-small text-text">
                {result === 'copied' && t.copied}
                {result === 'failed' && t.copyFailed}
              </div>
              {result === 'failed' && (
                <input
                  readOnly
                  aria-label={t.linkLabel}
                  value={link}
                  data-testid="send-loop-link"
                  onFocus={(e) => e.currentTarget.select()}
                  className="min-h-control w-full rounded-md border-[1.5px] border-border-strong bg-bg px-space-3 font-body text-small text-text"
                />
              )}
              <div className="flex flex-col gap-space-2">
                {/* The first thing in the dialog to reach: the privacy line is read before it. */}
                <Button onPress={() => void send()} isLoading={busy} data-testid="send-loop-action">
                  {t.action}
                </Button>
                <Button
                  variant="secondary"
                  onPress={() => setOpen(false)}
                  data-testid="send-loop-cancel"
                >
                  {result === 'copied' || result === 'failed' ? t.done : t.cancel}
                </Button>
              </div>
            </Dialog>
          </Modal>
        </ModalOverlay>
      </DialogTrigger>
    </div>
  );
}
