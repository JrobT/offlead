import { CaretLeft } from '@phosphor-icons/react/dist/csr/CaretLeft';
import { Link } from 'react-router';
import { devPagesEnabled } from '../../app/dev/registry';
import { Screen, useDocumentTitle } from '../../app/Screen';
import { useGoBack } from '../../app/back';
import { useTheme, type ThemeChoice } from '../../lib/settings';
import { strings } from '../../strings';
import { Segmented } from '../../ui/Segmented';

const themeOptions = [
  { value: 'system', label: strings.settings.theme.system },
  { value: 'light', label: strings.settings.theme.light },
  { value: 'dark', label: strings.settings.theme.dark },
];

/**
 * Behind the gear on Walk (SPEC §9). Only the theme so far; units, pace,
 * privacy, delete-all, credits and legal arrive in T21. It's a page of its
 * own with a Back control, so the tab bar stays out of the way.
 */
export function SettingsScreen() {
  useDocumentTitle(strings.settings.title);
  const [theme, setTheme] = useTheme();
  const goBack = useGoBack();
  return (
    <div className="flex h-dvh flex-col bg-bg text-text">
      <div aria-hidden="true" className="h-[var(--ol-inset-top)] shrink-0" />
      <main className="min-h-0 flex-1 overflow-y-auto">
        <Screen>
          <div className="flex min-h-touch items-center">
            <button
              type="button"
              onClick={goBack}
              className="-ml-space-2 flex min-h-touch items-center gap-space-1 rounded-pill pr-space-3 pl-space-2 font-body text-body font-semibold text-primary outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid focus-visible:outline-accent"
            >
              <CaretLeft size={24} weight="bold" aria-hidden />
              {strings.nav.back}
            </button>
          </div>
          <h1 className="mt-space-3 font-display text-display-l font-black">
            {strings.settings.title}
          </h1>
          <section className="mt-space-5">
            <h2 id="theme-heading" className="font-display text-subtitle font-extrabold">
              {strings.settings.themeLabel}
            </h2>
            <Segmented
              className="mt-space-3 w-full"
              aria-labelledby="theme-heading"
              value={theme}
              onChange={(value) => void setTheme(value as ThemeChoice)}
              options={themeOptions}
            />
          </section>
          {devPagesEnabled && (
            // Device test builds only (VITE_DEV_PAGES=true); compiled out of production.
            <section className="mt-space-5">
              <Link
                to="/dev"
                className="font-body text-body font-semibold text-primary underline underline-offset-4"
              >
                Developer pages
              </Link>
            </section>
          )}
        </Screen>
      </main>
    </div>
  );
}
