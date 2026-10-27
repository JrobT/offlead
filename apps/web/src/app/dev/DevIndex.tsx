import { Link } from 'react-router';
import { devStrings } from './devStrings';
import { Screen, useDocumentTitle } from '../Screen';
import { devRegistry } from './registry';

/** `/dev`: lists every page found in src/dev. Dev builds only. */
export function DevIndex() {
  useDocumentTitle(devStrings.indexTitle);
  return (
    <main className="min-h-dvh bg-bg text-text">
      <Screen insetTop>
        <h1 className="font-display text-display-l font-black">{devStrings.indexTitle}</h1>
        <p className="mt-space-2 text-body text-text-muted">{devStrings.indexIntro}</p>
        <ul className="mt-space-5 flex flex-col gap-space-2">
          {devRegistry.map(({ name, file }) => (
            <li key={name}>
              <Link
                to={`/dev/${name}`}
                className="flex min-h-touch items-center justify-between gap-space-3 rounded-md bg-surface px-space-3 py-space-2 text-body font-semibold text-primary underline-offset-4 outline-none hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid focus-visible:outline-accent"
              >
                <span>/dev/{name}</span>
                <span className="text-small font-medium text-text-muted">{file}</span>
              </Link>
            </li>
          ))}
        </ul>
      </Screen>
    </main>
  );
}
