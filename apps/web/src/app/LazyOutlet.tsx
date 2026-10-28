import { Component, Suspense, type ReactNode } from 'react';
import { Outlet, useLocation } from 'react-router';
import { strings } from '../strings';
import { Button } from '../ui/Button';
import { EmptyState } from '../ui/EmptyState';

/** The small error state for a screen whose chunk (or code) failed: say so, offer Reload. */
function RouteFailed() {
  return (
    <EmptyState
      as="h1"
      className="mt-space-5 px-space-3"
      pose="oops"
      title={strings.updated.title}
      body={strings.updated.body}
      action={<Button onPress={() => window.location.reload()}>{strings.updated.action}</Button>}
    />
  );
}

class RouteBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override componentDidCatch(error: unknown) {
    console.warn('[routes] a screen failed to load', error);
  }
  override render() {
    return this.state.failed ? <RouteFailed /> : this.props.children;
  }
}

/**
 * Where a lazy screen waits (Suspense) and where its failure lands (an error
 * state with Reload, not a blank page). The boundary resets on navigation.
 */
export function LazyOutlet() {
  const { key } = useLocation();
  return (
    <RouteBoundary key={key}>
      <Suspense fallback={null}>
        <Outlet />
      </Suspense>
    </RouteBoundary>
  );
}
