import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GeoPermission } from '../../lib/platform/types';
import { strings } from '../../strings';
import { INTRO_PATH, introSeen, postcodeStartChosen, resetIntroChoiceForTests } from './intro';
import { IntroScreen } from './IntroScreen';

const geoMock = vi.hoisted(() => ({
  permission: vi.fn<() => Promise<GeoPermission>>(),
  requestPermission: vi.fn<() => Promise<GeoPermission>>(),
}));
vi.mock('../../lib/platform/geo', () => ({ geo: geoMock }));

const t = strings.intro;

function mount() {
  return render(
    <MemoryRouter initialEntries={[INTRO_PATH]}>
      <Routes>
        <Route path={INTRO_PATH} element={<IntroScreen />} />
        <Route index element={<h1>Walk home</h1>} />
      </Routes>
    </MemoryRouter>,
  );
}

const h1 = (name: string) => screen.getByRole('heading', { level: 1, name });
const home = () => screen.findByRole('heading', { level: 1, name: 'Walk home' });

beforeEach(() => {
  geoMock.requestPermission.mockReset();
  geoMock.permission.mockReset();
  geoMock.permission.mockResolvedValue('prompt');
  resetIntroChoiceForTests();
});
afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe('IntroScreen', () => {
  it('walks through what Offlead does, the privacy line and the location explainer', async () => {
    mount();
    expect(h1(t.whatTitle)).toBeTruthy();
    expect(screen.getByText(t.whatBody)).toBeTruthy();
    expect(screen.getByText(t.step(1, 3))).toBeTruthy();
    expect(screen.getByTestId('teemo')).toBeTruthy();
    expect(screen.getByTestId('home-map').getAttribute('data-variant')).toBe('loop');

    fireEvent.click(screen.getByRole('button', { name: t.next }));
    expect(h1(t.privacyTitle)).toBeTruthy();
    expect(screen.getByText(t.privacyBody)).toBeTruthy();
    expect(screen.getByText(t.step(2, 3))).toBeTruthy();
    expect(screen.getByTestId('home-map').getAttribute('data-variant')).toBe('square');
    await waitFor(() => expect(document.activeElement).toBe(h1(t.privacyTitle)));

    fireEvent.click(screen.getByRole('button', { name: t.next }));
    const heading = h1(strings.goal.explainerTitle);
    // The explainer's section is named by the intro's h1.
    expect(screen.getByRole('region', { name: strings.goal.explainerTitle })).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(heading));
    expect(screen.queryByRole('button', { name: t.next })).toBeNull();
    expect(introSeen()).toBe(false);
  });

  it('the privacy line says what decision 67 promises: a ~500 m square, the rest on the phone', () => {
    expect(t.privacyBody).toContain('square about 500 m across');
    expect(t.privacyBody).toContain('stay on this phone');
  });

  it('Skip, on any step, goes home and never shows the intro again', async () => {
    mount();
    fireEvent.click(screen.getByRole('button', { name: t.next }));
    fireEvent.click(screen.getByRole('button', { name: t.skip }));
    await home();
    expect(introSeen()).toBe(true);
    expect(postcodeStartChosen()).toBe(false);
  });

  it('"Use my location" asks once, then goes home whatever the answer', async () => {
    let answer: (p: GeoPermission) => void = () => undefined;
    geoMock.requestPermission.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    mount();
    fireEvent.click(screen.getByRole('button', { name: t.next }));
    fireEvent.click(screen.getByRole('button', { name: t.next }));
    fireEvent.click(screen.getByRole('button', { name: strings.goal.explainerAllow }));
    expect(geoMock.requestPermission).toHaveBeenCalledTimes(1);
    // While the system prompt is up, the button shows it is busy and the intro stays put.
    expect(await screen.findByRole('progressbar', { name: 'Loading' })).toBeTruthy();
    expect(introSeen()).toBe(false);
    answer('denied');
    await home();
    expect(introSeen()).toBe(true);
  });

  it('goes home as soon as the prompt is answered, without waiting for a position', async () => {
    geoMock.requestPermission.mockReturnValue(new Promise(() => undefined)); // the fix never comes
    mount();
    fireEvent.click(screen.getByRole('button', { name: t.next }));
    fireEvent.click(screen.getByRole('button', { name: t.next }));
    fireEvent.click(screen.getByRole('button', { name: strings.goal.explainerAllow }));
    await screen.findByRole('progressbar', { name: 'Loading' });
    geoMock.permission.mockResolvedValue('granted');
    await home();
    expect(introSeen()).toBe(true);
  });

  it('"Type a postcode instead" goes home and remembers the choice for this session', async () => {
    mount();
    fireEvent.click(screen.getByRole('button', { name: t.next }));
    fireEvent.click(screen.getByRole('button', { name: t.next }));
    fireEvent.click(screen.getByRole('button', { name: strings.goal.explainerPostcode }));
    await home();
    expect(introSeen()).toBe(true);
    expect(postcodeStartChosen()).toBe(true);
    expect(geoMock.requestPermission).not.toHaveBeenCalled();
  });
});
