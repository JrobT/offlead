import { Info } from '@phosphor-icons/react/dist/csr/Info';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { cx, focusRing } from '../../ui/cx';
import { GrowPanel } from './GrowPanel';

/**
 * The map's credits, compact: a 48 px "i" button that opens the credit line in a small panel.
 * OpenStreetMap's attribution guidance allows this on small screens, and a three-line credit
 * box at 130% text covered the route and, at the full snap, the Back button (Checkpoint C, C3).
 * Same text and links as the credit line the map draws along its own bottom edge, plus the
 * routing credit openrouteservice's terms ask for (it is the fallback router; spend audit) and
 * Natural England's, for the open access land the loops screen tests loops against (T41; the
 * Open Government Licence asks for the credit where the data is used, and the full line is in
 * the terms' credits).
 *
 * The root is a plain block, right-aligned, so the caller places it: on the map's top-right
 * corner (clear of Back and of the sheet), or in a sheet's `aboveEdge` slot, where the panel
 * opens upwards (`placement="above"`, the default). Pressing "i" again, Escape or anywhere
 * else closes it.
 */
const CREDITS = [
  { name: 'OpenStreetMap', href: 'https://www.openstreetmap.org/copyright', before: '© ' },
  { name: 'OpenFreeMap', href: 'https://openfreemap.org', before: '' },
  { name: 'OpenMapTiles', href: 'https://openmaptiles.org', before: '' },
  { name: 'openrouteservice by HeiGIT', href: 'https://openrouteservice.org', before: '© ' },
  {
    name: 'Natural England',
    href: 'https://www.data.gov.uk/dataset/05fa192a-06ba-4b2b-b98c-5b6bec5ff638/crow-act-2000-access-layer2',
    before: '© ',
  },
] as const;

export interface MapCreditsProps {
  /** Which side of the button the panel opens on. */
  placement?: 'above' | 'below';
  /** The button's accessible name. */
  label?: string;
  className?: string;
  /** Which edge of the button the panel lines up with: `left` when the button is at the screen's left. */
  align?: 'left' | 'right';
  /** More for the panel, under the credit line (the walking screen's "Fix the map" help). */
  children?: ReactNode;
}

export function MapCredits({
  placement = 'above',
  label = 'Map credits',
  className,
  align = 'right',
  children,
}: MapCreditsProps) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panelId = useId();

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    <div
      ref={root}
      // Tabbing on past the panel closes it, so focus never goes under it (WCAG 2.4.11; A1).
      onBlur={(event) => {
        const next = event.relatedTarget as Node | null;
        if (open && next && !root.current?.contains(next)) setOpen(false);
      }}
      data-testid="sheet-credits"
      data-open={open ? 'true' : 'false'}
      className={cx('pointer-events-none flex justify-end', className)}
    >
      <div className="relative">
        <button
          ref={button}
          type="button"
          aria-label={label}
          aria-expanded={open}
          aria-controls={panelId}
          data-testid="credits-button"
          onClick={() => setOpen((o) => !o)}
          className={cx(
            'ol-press pointer-events-auto flex size-touch cursor-pointer items-center justify-center rounded-pill bg-transparent',
            focusRing,
          )}
        >
          {/* 28 px to look at, 48 px to press (DESIGN.md §3). */}
          <span
            aria-hidden="true"
            className="flex size-[28px] items-center justify-center rounded-pill bg-bg/90 text-text-muted"
          >
            <Info size={18} weight="regular" aria-hidden />
          </span>
        </button>
        <GrowPanel
          open={open}
          // The panel grows from the middle of the button it is lined up with.
          origin={`${align === 'left' ? 'calc(var(--ol-touch) / 2)' : 'calc(100% - var(--ol-touch) / 2)'} ${placement === 'above' ? 'calc(100% + var(--ol-touch) / 2)' : 'calc(var(--ol-touch) / -2)'}`}
          id={panelId}
          data-testid="credits-panel"
          className={cx(
            'pointer-events-auto absolute m-0 w-max max-w-[min(22rem,calc(100vw-var(--ol-space-5)))]',
            'rounded-md bg-bg px-space-3 py-space-2 text-left font-body text-small text-text-muted shadow-sheet',
            align === 'left' ? 'left-0' : 'right-0',
            placement === 'above' ? 'bottom-full' : 'top-full',
            // More than the credit line (the walking screen's "Fix the map" help): at large text
            // it scrolls inside the map instead of running off its top.
            Boolean(children) && 'max-h-[50dvh] overflow-y-auto overscroll-contain',
          )}
        >
          <p className="m-0">
            {CREDITS.map(({ name, href, before }, i) => (
              <span key={name}>
                {i === 0 ? '' : ' · '}
                {before}
                <a
                  href={href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline underline-offset-2"
                >
                  {name}
                </a>
                {i === 0 ? ' contributors' : ''}
              </span>
            ))}
          </p>
          {children}
        </GrowPanel>
      </div>
    </div>
  );
}
