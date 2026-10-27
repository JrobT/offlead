import { Suspense } from 'react';
import { Link, useParams } from 'react-router';
import { devStrings } from './devStrings';
import { Screen } from '../Screen';
import { findDevPage } from './registry';

/** `/dev/:name`: loads src/dev/<Name>.tsx on demand. */
export function DevPage() {
  const { name } = useParams();
  const entry = findDevPage(name);
  if (!entry) {
    return (
      <main className="min-h-dvh bg-bg text-text">
        <Screen insetTop>
          <h1 className="font-display text-title font-extrabold">{devStrings.unknownTitle}</h1>
          <p className="mt-space-3">
            <Link to="/dev" className="font-semibold text-primary underline underline-offset-4">
              {devStrings.indexTitle}
            </Link>
          </p>
        </Screen>
      </main>
    );
  }
  return (
    <Suspense fallback={null}>
      <entry.Component />
    </Suspense>
  );
}
