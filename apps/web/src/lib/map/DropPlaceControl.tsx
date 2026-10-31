/** A pointer-free place drop: a toggle, a crosshair, and a confirm button (DESIGN.md §6). */
import { useEffect, useRef, useState } from 'react';
import { MapPinPlus } from '@phosphor-icons/react/dist/csr/MapPinPlus';
import { cx, focusRing } from '../../ui/cx';
import { placeStrings } from '../../features/places/placeStrings';

export interface DropPlaceControlProps {
  onDrop: () => void;
  /** Pixels of the map covered at the bottom by a sheet (default 0). */
  bottomInset?: number;
  className?: string;
}

const toggleButton = cx(
  'pointer-events-auto flex size-touch cursor-pointer items-center justify-center rounded-pill bg-bg text-text',
  'hover:bg-surface ol-press',
  focusRing,
);

const confirmButton = cx(
  'pointer-events-auto flex cursor-pointer items-center justify-center rounded-pill bg-primary text-on-primary shadow-lip-lg',
  'hov:bg-primary-hover press:translate-y-space-1 press:shadow-none',
  'min-h-control px-space-4',
  focusRing,
);

const crosshairSize = 32;

/**
 * A pointer-free place drop: a toggle button, a crosshair at the centre of the visible map,
 * and a 'Drop a place here' button under it. MapLibre-free: the parent supplies `onDrop`.
 */
export function DropPlaceControl({ onDrop, bottomInset = 0, className }: DropPlaceControlProps) {
  const [on, setOn] = useState(false);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);

  const centerY = `calc((100% - ${bottomInset}px) / 2)`;
  const confirmTop = `calc((100% - ${bottomInset}px) / 2 + 28px)`;

  // Move focus to confirm when mode turns on.
  useEffect(() => {
    if (on) {
      confirmRef.current?.focus();
    }
  }, [on]);

  // Escape while on turns off and returns focus to the toggle.
  useEffect(() => {
    if (!on) return;
    const handle = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOn(false);
        toggleRef.current?.focus();
      }
    };
    window.addEventListener('keydown', handle);
    return () => window.removeEventListener('keydown', handle);
  }, [on]);

  const handleConfirm = () => {
    onDrop();
    setOn(false);
    toggleRef.current?.focus();
  };

  return (
    <>
      {/* Toggle button: the parent places it with `className`. The crosshair and the confirm
          button below are positioned against the map, so there is no wrapper to hold them. */}
      <button
        ref={toggleRef}
        type="button"
        data-testid="drop-place-toggle"
        aria-label={placeStrings.dropToggle}
        aria-pressed={on}
        onClick={() => setOn((v) => !v)}
        className={cx(toggleButton, className)}
      >
        <MapPinPlus size={24} weight="regular" aria-hidden />
      </button>

      {/* Crosshair + confirm, only when on */}
      {on && (
        <>
          {/* Crosshair: absolutely centred, non-interactive */}
          <div
            data-testid="drop-place-crosshair"
            aria-hidden="true"
            className="pointer-events-none absolute left-1/2 z-10 -translate-x-1/2 -translate-y-1/2"
            style={{ top: centerY }}
          >
            <svg
              width={crosshairSize}
              height={crosshairSize}
              viewBox={`0 0 ${crosshairSize} ${crosshairSize}`}
              fill="none"
              className="text-accent"
            >
              {/* Ring */}
              <circle
                cx={crosshairSize / 2}
                cy={crosshairSize / 2}
                r={8}
                stroke="currentColor"
                strokeWidth={2}
              />
              {/* Four ticks */}
              <line
                x1={crosshairSize / 2}
                y1={3}
                x2={crosshairSize / 2}
                y2={10}
                stroke="currentColor"
                strokeWidth={2}
                strokeLinecap="round"
              />
              <line
                x1={crosshairSize / 2}
                y1={22}
                x2={crosshairSize / 2}
                y2={crosshairSize - 3}
                stroke="currentColor"
                strokeWidth={2}
                strokeLinecap="round"
              />
              <line
                x1={3}
                y1={crosshairSize / 2}
                x2={10}
                y2={crosshairSize / 2}
                stroke="currentColor"
                strokeWidth={2}
                strokeLinecap="round"
              />
              <line
                x1={22}
                y1={crosshairSize / 2}
                x2={crosshairSize - 3}
                y2={crosshairSize / 2}
                stroke="currentColor"
                strokeWidth={2}
                strokeLinecap="round"
              />
            </svg>
          </div>

          {/* Confirm button */}
          <button
            ref={confirmRef}
            type="button"
            data-testid="drop-place-confirm"
            onClick={handleConfirm}
            className={cx(confirmButton, 'absolute left-1/2 z-10 -translate-x-1/2')}
            style={{ top: confirmTop }}
          >
            {placeStrings.dropHere}
          </button>
        </>
      )}

      {/* Live region */}
      <div aria-live="polite" className="sr-only" data-testid="drop-place-live">
        {on ? placeStrings.dropOn : ''}
      </div>
    </>
  );
}
