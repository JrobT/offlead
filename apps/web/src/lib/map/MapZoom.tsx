import { Minus } from '@phosphor-icons/react/dist/csr/Minus';
import { Plus } from '@phosphor-icons/react/dist/csr/Plus';
import { cx, focusRing } from '../../ui/cx';

export interface MapZoomProps {
  onZoomIn: () => void;
  onZoomOut: () => void;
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
 * passes what each does. Shown on wide screens, where there is a mouse and room; on a phone the
 * strip of map is often covered by a sheet or a card, and a pinch or double tap works.
 */
export function MapZoom({ onZoomIn, onZoomOut, className }: MapZoomProps) {
  return (
    <div
      role="group"
      aria-label="Map zoom"
      data-testid="map-zoom"
      className={cx('flex flex-col overflow-hidden rounded-pill shadow-sheet', className)}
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
