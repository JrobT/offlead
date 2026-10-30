import type { LatLng } from '@offlead/core';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { strings } from '../../strings';
import { Button } from '../../ui/Button';
import { cx } from '../../ui/cx';
import { Field } from './Field';
import { lookupPostcode, type PostcodeResult } from './startPointApi';

const t = strings.goal;

/** First time: say why we ask, before the system prompt appears. */
export function LocationExplainer({
  onAllow,
  onPostcode,
  heading,
  busy = false,
  className,
}: {
  onAllow: () => void;
  onPostcode: () => void;
  /**
   * The intro's last step (T34) draws its own h1 and moves focus there itself; on Walk the
   * explainer has an h2 and takes focus on its first button.
   */
  heading?: ReactNode;
  /** "Use my location" waits for the system prompt. */
  busy?: boolean;
  className?: string;
}) {
  const allowRef = useRef<HTMLButtonElement>(null);
  const own = heading === undefined;
  useEffect(() => {
    if (own) allowRef.current?.focus();
  }, [own]);
  return (
    <section
      aria-labelledby="goal-explainer"
      className={cx('flex flex-col gap-space-3', className)}
    >
      <div className="flex flex-col gap-space-1">
        {own ? (
          <h2 id="goal-explainer" className="font-display text-title font-extrabold">
            {t.explainerTitle}
          </h2>
        ) : (
          heading
        )}
        <p className="font-body text-body text-text-muted">{t.explainerBody}</p>
      </div>
      {/* mt-auto: in the intro the section fills the screen and the buttons sit at the bottom. */}
      <div className="mt-auto flex flex-col items-stretch gap-space-2">
        <Button ref={allowRef} onPress={onAllow} isLoading={busy}>
          {t.explainerAllow}
        </Button>
        <Button variant="quiet" onPress={onPostcode}>
          {t.explainerPostcode}
        </Button>
      </div>
    </section>
  );
}

const lookupError: Record<Exclude<PostcodeResult, { ok: true }>['reason'], string> = {
  empty: t.postcodeEmpty,
  invalid: t.postcodeInvalid,
  unsupported: t.postcodeUnsupported,
  offline: strings.errors.noSignal,
  error: t.postcodeError,
};

/** The fallback when location is refused or unavailable. */
export function PostcodeEntry({
  intro,
  onPoint,
  onOpenLocationSettings,
}: {
  /** Why we're asking: the refused, off or unavailable copy. */
  intro: string;
  onPoint: (point: LatLng) => void;
  /** Only when Location is off and the phone can open its settings: adds that button. */
  onOpenLocationSettings?: () => void;
}) {
  const [value, setValue] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const request = useRef<AbortController | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
    return () => request.current?.abort();
  }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError(undefined);
    const result = await lookupPostcode(value, { signal: controller.signal }).catch(
      () => ({ ok: false, reason: 'error' }) as const,
    );
    if (controller.signal.aborted) return;
    setBusy(false);
    if (result.ok) onPoint(result.point);
    else {
      setError(lookupError[result.reason]);
      inputRef.current?.focus();
    }
  }

  return (
    <form onSubmit={(e) => void submit(e)} noValidate className="flex flex-col gap-space-3">
      <p className="font-body text-body text-text-muted">{intro}</p>
      {onOpenLocationSettings && (
        <Button variant="secondary" onPress={onOpenLocationSettings}>
          {t.openLocationSettings}
        </Button>
      )}
      <Field
        label={t.postcodeLabel}
        value={value}
        onChange={(v) => {
          setValue(v);
          setError(undefined);
        }}
        error={error}
        placeholder={t.postcodePlaceholder}
        autoComplete="postal-code"
        inputRef={inputRef}
      />
      <Button type="submit" isLoading={busy}>
        {t.postcodeGo}
      </Button>
    </form>
  );
}
