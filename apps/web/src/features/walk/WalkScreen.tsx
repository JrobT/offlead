import { GearSix } from '@phosphor-icons/react/dist/csr/GearSix';
import { Link } from 'react-router';
import { Screen, useDocumentTitle } from '../../app/Screen';
import { strings } from '../../strings';
import { TeemoSlot } from '../../ui/TeemoSlot';

/**
 * Home. Placeholder until T9 adds the goal chips and start point; it already
 * has the greeting, Teemo's slot (DESIGN.md §7: appears at the first open and
 * greeting) and the Settings icon (SPEC §9).
 */
export function WalkScreen() {
  useDocumentTitle(strings.appName);
  return (
    <Screen>
      <div className="flex min-h-touch justify-end">
        <Link
          to="/settings"
          aria-label={strings.nav.settings}
          className="flex size-touch items-center justify-center rounded-pill text-text outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid focus-visible:outline-accent"
        >
          <GearSix size={24} weight="regular" aria-hidden />
        </Link>
      </div>
      <div className="mt-space-4 flex flex-col items-start gap-space-4">
        <TeemoSlot size={120} />
        <h1 className="font-display text-display-l font-black">{strings.home.greeting}</h1>
      </div>
    </Screen>
  );
}
