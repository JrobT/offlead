import { Crosshair } from '@phosphor-icons/react/dist/csr/Crosshair';
import { cx, focusRing } from '../../ui/cx';

export interface RecenterButtonProps {
  /** Shown only while this is true; when it is false nothing is rendered (so nothing to tab to). */
  visible: boolean;
  onPress: () => void;
  /** The button's accessible name; say what it frames ("Re-centre on this loop"). */
  label?: string;
  /** Where to put it: the caller positions it (absolute over the map, or in a sheet's `aboveEdge`). */
  className?: string;
}

/**
 * The map's re-centre control (DESIGN.md §6, "Map control"): a 48 px `bg` circle with a
 * crosshair, `surface` on hover, 0.95 on press. A screen shows it once what it is about (the
 * loop, the walker) has left the view, and its `onPress` puts the camera back (a `flyToLoop`
 * or `fitLine` with the screen's own padding). MapLibre-free, so it can sit in the app shell's
 * bundle; the loops screen and the walking screen both use it.
 */
export function RecenterButton({
  visible,
  onPress,
  label = 'Re-centre map',
  className,
}: RecenterButtonProps) {
  if (!visible) return null;
  return (
    <button
      type="button"
      aria-label={label}
      data-testid="recenter-button"
      onClick={onPress}
      className={cx(
        'pointer-events-auto flex size-touch cursor-pointer items-center justify-center rounded-pill bg-bg text-text',
        'hover:bg-surface active:scale-95 motion-reduce:transition-none',
        focusRing,
        className,
      )}
    >
      <Crosshair size={24} weight="regular" aria-hidden />
    </button>
  );
}
