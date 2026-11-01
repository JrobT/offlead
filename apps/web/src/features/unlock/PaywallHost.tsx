/**
 * Mounts the paywall once the walker has opened it for the first time. The sheet and its
 * dialog code are a separate chunk, so the first load (150 KB gzip budget) never carries them.
 */
import { lazy, Suspense } from 'react';
import { usePaywall } from './paywallStore';

const PaywallSheet = lazy(() =>
  import('./PaywallSheet').then((m) => ({ default: m.PaywallSheet })),
);

export function PaywallHost() {
  const { session } = usePaywall();
  if (session === 0) return null;
  return (
    <Suspense fallback={null}>
      <PaywallSheet />
    </Suspense>
  );
}
