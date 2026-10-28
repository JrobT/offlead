import type { Walk } from '@offlead/core';
import { useMemo } from 'react';
import { statsStrings as t } from './statsStrings';
import { MAP_H, MAP_W, overviewPaths } from './statsView';

/**
 * Every recorded track at once, in `primary`, on one flat SVG (no tiles: the
 * Stats tab opens instantly and works offline). Tracks overlap where you walk
 * most, so busy streets read darker.
 */
export function AllWalksMap({ walks }: { walks: readonly Pick<Walk, 'track'>[] }) {
  const paths = useMemo(() => overviewPaths(walks), [walks]);
  if (paths.length === 0) return null;
  return (
    <svg
      role="img"
      aria-label={t.mapLabel(paths.length)}
      data-testid="all-walks-map"
      viewBox={`0 0 ${MAP_W} ${MAP_H}`}
      className="h-auto w-full rounded-lg border border-border-subtle bg-surface"
    >
      <g fill="none" strokeLinecap="round" strokeLinejoin="round" opacity={0.55}>
        {paths.map((d, i) => (
          <path key={i} d={d} className="stroke-primary" strokeWidth={3} />
        ))}
      </g>
    </svg>
  );
}
