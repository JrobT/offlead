// The map's public face. `WalkMap` is lazy: MapLibre (~1 MB) lands in its own
// chunk, so the app shell never pays for it. Everything exported here besides
// `WalkMap` is MapLibre-free.
import { Component, Fragment, lazy, Suspense, type ComponentProps, type ReactNode } from 'react';

const loadWalkMap = () => import('./WalkMap');
// Not a constant: React.lazy remembers a failed import, so "Try again" makes a new one.
let LazyWalkMap = lazy(loadWalkMap);

type WalkMapProps = ComponentProps<typeof LazyWalkMap> & {
  /** Take over the failure notice (see `MapFailureHandler`). */
  onFailure?: MapFailureHandler;
};

/** DESIGN.md §9, "No signal". Moves to strings.ts when T7 lands. */
export const MAP_UNAVAILABLE_COPY =
  "No signal. Teemo can't sniff out loops offline. Try again when you're connected.";

/** Called when the map fails to load, with its retry; and with null once a retry starts. */
export type MapFailureHandler = (retry: (() => void) | null) => void;

interface BoundaryProps {
  className?: string;
  children: ReactNode;
  onFailure?: MapFailureHandler;
}

/** Shows the error copy if the map's chunk (or the map) fails to load. */
class MapBoundary extends Component<BoundaryProps, { failed: boolean; attempt: number }> {
  override state = { failed: false, attempt: 0 };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override componentDidCatch(error: unknown) {
    console.warn('[map] the map failed to load', error);
    this.props.onFailure?.(this.retry);
  }

  private retry = () => {
    this.props.onFailure?.(null);
    LazyWalkMap = lazy(loadWalkMap);
    this.setState((s) => ({ failed: false, attempt: s.attempt + 1 }));
  };

  override render() {
    if (!this.state.failed) {
      // A new key remounts the map, which then reads the fresh `LazyWalkMap`.
      return <Fragment key={this.state.attempt}>{this.props.children}</Fragment>;
    }
    // A screen that takes the failure over (the loops screen: its sheet covers this box, so the
    // message and Try again would be hidden behind it) draws its own notice; here is only the
    // quiet ground, so there is no second alert and no button hidden under the sheet.
    if (this.props.onFailure) {
      return (
        <div
          className={['bg-surface', this.props.className].filter(Boolean).join(' ')}
          data-testid="walk-map-error"
          data-reported="true"
        />
      );
    }
    return (
      <div
        className={[
          'flex flex-col items-start justify-center gap-space-2 bg-surface p-space-3 text-text',
          this.props.className,
        ]
          .filter(Boolean)
          .join(' ')}
        data-testid="walk-map-error"
        role="alert"
      >
        <p className="m-0 max-w-[65ch] font-body text-body">{MAP_UNAVAILABLE_COPY}</p>
        <button
          type="button"
          onClick={this.retry}
          className="ol-press min-h-touch cursor-pointer rounded-md bg-transparent px-space-3 font-body text-body font-semibold text-primary underline underline-offset-4 outline-offset-2 focus-visible:outline-2 focus-visible:outline-accent"
        >
          Try again
        </button>
      </div>
    );
  }
}

function MapLoader(props: ComponentProps<typeof LazyWalkMap>) {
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

export function WalkMap({ onFailure, ...props }: WalkMapProps) {
  return (
    <MapBoundary className={props.className} onFailure={onFailure}>
      <MapLoader {...props} />
    </MapBoundary>
  );
}

export type { WalkMapHandle, WalkMapProps } from './WalkMap';
export type { MapFallback, BasemapStatus } from './basemap';
export type { Bounds, LineInput } from './lines';
export { lineBounds, pointAtFraction, toLine } from './lines';
export { routeDrawDuration } from './motion';
export { flyToLoop, fitLine, setRoute } from './helpers';
