// The summary's way into sharing (T18): a "Share your walk" button that opens
// the composer with the platform's share delivery. The composer and the
// provider load on first tap, so the summary stays light.
import type { Walk } from '@offlead/core';
import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { loadShareProvider } from '../../lib/platform/share';
import type { ShareProvider } from '../../lib/platform/types';
import { Button } from '../../ui/Button';
import { shareStrings } from './shareStrings';
import type { ShareCardData, Units } from './shareTypes';

const ShareComposer = lazy(() => import('./ShareComposer'));

export interface ShareWalkProps {
  walk: Walk;
  units: Units;
  /** The cleaned track as lng/lat segments (the summary's route preview). */
  segments: [number, number][][];
}

export function ShareWalk({ walk, units, segments }: ShareWalkProps) {
  const t = shareStrings.walk;
  const [open, setOpen] = useState(false);
  const [provider, setProvider] = useState<ShareProvider>();

  useEffect(() => {
    if (!open || provider) return;
    let cancelled = false;
    void loadShareProvider().then((p) => {
      if (!cancelled) setProvider(p);
    });
    return () => {
      cancelled = true;
    };
  }, [open, provider]);

  const data = useMemo<ShareCardData>(
    () => ({
      startedAt: walk.startedAt,
      durationSec: walk.durationSec,
      distanceM: walk.distanceM,
      stepsEst: walk.stepsEst,
      greenShare: walk.greenShare,
      line: segments.flat(),
    }),
    [walk, segments],
  );

  if (!open) {
    return (
      <Button variant="secondary" onPress={() => setOpen(true)}>
        {t.open}
      </Button>
    );
  }

  const loading = (
    <p role="status" className="text-center font-body text-body text-text-muted">
      {t.loading}
    </p>
  );
  if (!provider) return loading;
  return (
    <Suspense fallback={loading}>
      <ShareComposer data={data} units={units} share={provider} />
    </Suspense>
  );
}
