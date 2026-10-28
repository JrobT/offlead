import { Minus } from '@phosphor-icons/react/dist/csr/Minus';
import { Plus } from '@phosphor-icons/react/dist/csr/Plus';
import { cx, focusRing } from '../../ui/cx';

export interface MapZoomProps {
  onZoomIn: () => void;
  onZoomOut: () => void;
  /** Side by side (a phone's top or bottom row) instead of stacked. */
  horizontal?: boolean;
  className?: string;
}

const button = cx(
  'flex size-touch cursor-pointer items-center justify-center bg-bg text-text',
  'hover:bg-surface active:scale-95 motion-reduce:transition-none',
  focusRing,
);

/**
 * Zoom in and out, as plain buttons (WCAG 2.5.1: a pinch has a single-pointer alternative; the
 * keys +/- already zoom the focused map). Two 48 px buttons in one pill. MapLibre-free: the map
 * passes what each does. On wide screens the map draws it down its right edge; on a phone the
 * screen puts it, side by side, in its own row of map controls, clear of Back, the credits "i",
 * the re-centre button and the sheet.
 */
export function MapZoom({ onZoomIn, onZoomOut, horizontal = false, className }: MapZoomProps) {
  return (
    <div
      role="group"
      aria-label="Map zoom"
      data-testid="map-zoom"
      className={cx(
        'pointer-events-auto flex overflow-hidden rounded-pill shadow-sheet',
        horizontal ? 'flex-row' : 'flex-col',
        className,
      )}
    >
      <button
        type="button"
        aria-label="Zoom in"
        data-testid="map-zoom-in"
        onClick={onZoomIn}
        className={button}
      >
        <Plus size={24} weight="regular" aria-hidden />
      </button>
      <button
        type="button"
        aria-label="Zoom out"
        data-testid="map-zoom-out"
        onClick={onZoomOut}
        className={button}
      >
        <Minus size={24} weight="regular" aria-hidden />
      </button>
    </div>
  );
}
