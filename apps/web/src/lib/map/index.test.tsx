import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const chunk = vi.hoisted(() => ({ fails: true, loads: 0 }));

// The map's chunk: fails to load until the test says the network is back.
vi.mock('./WalkMap', () => {
  chunk.loads += 1;
  if (chunk.fails) throw new Error('Failed to fetch dynamically imported module');
  return { default: () => <div data-testid="the-map">map</div> };
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('<WalkMap> boundary', () => {
  it('shows the DESIGN.md "no signal" copy, with a retry, when the chunk fails', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { WalkMap, MAP_UNAVAILABLE_COPY } = await import('./index');
    render(<WalkMap className="h-40" />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(MAP_UNAVAILABLE_COPY);
    expect(MAP_UNAVAILABLE_COPY).toBe(
      "No signal. Teemo can't sniff out loops offline. Try again when you're connected.",
    );
    expect(alert.className).toContain('h-40');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
    expect(screen.queryByTestId('the-map')).toBeNull();
  });

  it('loads the map when "Try again" is pressed and the network is back', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    chunk.fails = true;
    const { WalkMap } = await import('./index');
    render(<WalkMap />);
    await screen.findByRole('alert');
    chunk.fails = false;
    // React.lazy remembers a failed import; retrying has to make a fresh one.
    vi.resetModules();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.getByTestId('the-map')).toBeTruthy());
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
