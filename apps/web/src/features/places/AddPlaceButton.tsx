import { MapPinPlus } from '@phosphor-icons/react/dist/csr/MapPinPlus';
import { cx, focusRing } from '../../ui/cx';
import { placeStrings } from './placeStrings';

export interface AddPlaceButtonProps {
  onPress: () => void;
  className?: string;
}

/**
 * A map control (DESIGN.md §6: a 48 px `bg` circle with a `text` icon) that drops a place at the
 * walker's own position. The screen only shows it while it knows where the walker is.
 */
export function AddPlaceButton({ onPress, className }: AddPlaceButtonProps) {
  return (
    <button
      type="button"
      data-testid="add-place"
      onClick={onPress}
      aria-label={placeStrings.addHere}
      className={cx(
        'pointer-events-auto flex size-touch cursor-pointer items-center justify-center rounded-pill bg-bg text-text',
        'hover:bg-surface active:scale-95 motion-reduce:transition-none',
        focusRing,
        className,
      )}
    >
      <MapPinPlus size={24} weight="regular" aria-hidden />
    </button>
  );
}
