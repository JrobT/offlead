import { CaretRight } from '@phosphor-icons/react/dist/csr/CaretRight';
import { Link } from 'react-router';
import { strings } from '../../strings';
import { cx, focusRing } from '../../ui/cx';
import { distanceText, durationText, whenText } from '../history/format';
import { historyStrings } from '../history/historyStrings';
import { walkDetailPath } from '../history/paths';
import { useWalkHistory } from '../history/useWalkHistory';

/**
 * "Your last walk" on Walk home (X3, finding 7): one row back to the most recent finished walk,
 * so Home is a launcher with a way back to yesterday's loop. Nothing until there is a walk.
 */
export function LastWalk() {
  const history = useWalkHistory();
  if (history.status !== 'ready') return null;
  const walk = history.walks[0];
  if (!walk) return null;
  const name = (walk.loopId && history.loops.get(walk.loopId)?.autoName) || historyStrings.freeWalk;
  return (
    <Link
      to={walkDetailPath(walk.id)}
      data-testid="last-walk"
      className={cx(
        'ol-press ol-press-card mt-space-3 flex min-h-touch items-center gap-space-3 rounded-lg bg-surface p-space-3 text-text no-underline',
        'hov:bg-primary-soft',
        focusRing,
      )}
    >
      <span className="min-w-0 flex-1">
        <span className="block text-small font-semibold text-text-muted">
          {strings.home.lastWalk}
        </span>
        <span className="block truncate font-semibold">{name}</span>
        <span className="block text-small text-text-muted">
          {whenText(walk.startedAt)} · {distanceText(walk.distanceM, history.units)} ·{' '}
          {durationText(walk.durationSec)}
        </span>
      </span>
      <CaretRight size={20} aria-hidden className="shrink-0 text-text-muted" />
    </Link>
  );
}
