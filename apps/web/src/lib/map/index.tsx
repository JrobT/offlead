// The map's public face. `WalkMap` is lazy: MapLibre (~1 MB) lands in its own
// chunk, so the app shell never pays for it. Everything exported here besides
// `WalkMap` is MapLibre-free.
import { lazy, Suspense, type ComponentProps } from 'react';

const LazyWalkMap = lazy(() => import('./WalkMap'));

type WalkMapProps = ComponentProps<typeof LazyWalkMap>;

export function WalkMap(props: WalkMapProps) {
  return (
    <Suspense
      fallback={
        <div
          className={['bg-map-land', props.className].filter(Boolean).join(' ')}
          data-testid="walk-map-loading"
          aria-busy="true"
        />
      }
    >
      <LazyWalkMap {...props} />
    </Suspense>
  );
}

export type { WalkMapHandle, WalkMapProps } from './WalkMap';
export type { MapFallback, BasemapStatus } from './basemap';
export type { Bounds, LineInput } from './lines';
export { lineBounds, toLine } from './lines';
export { routeDrawDuration } from './motion';
export { flyToLoop, fitLine, setRoute } from './helpers';
