import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { db } from '../../lib/db/schema';
import { loadPlaces, resetPlaces, savePlace, usePlaces } from '../../lib/places';
import { PlaceDialog, type PlaceOutcome, type PlaceTarget } from './PlaceDialog';
import { placeStrings } from './placeStrings';
import { PlacesSection } from './PlacesSection';
import { usePlaceTools } from './usePlaceTools';

const d = placeStrings.dialog;

beforeEach(async () => {
  await db.places.clear();
  resetPlaces();
});
afterEach(cleanup);

const labelField = () => screen.getByTestId('place-label') as HTMLInputElement;
const type = (value: string) => fireEvent.change(labelField(), { target: { value } });
const button = (name: string) => screen.getByRole('button', { name });

describe('PlaceDialog: a new place', () => {
  function open(onDone: (outcome: PlaceOutcome) => void = () => {}) {
    const closed: string[] = [];
    const target: PlaceTarget = { kind: 'new', lat: 51.4612, lng: -0.1478 };
    render(<PlaceDialog target={target} onClose={() => closed.push('closed')} onDone={onDone} />);
    return closed;
  }

  it('says it stays on the phone, and offers the three ideas', () => {
    open();
    expect(screen.getByText(d.privacy)).toBeTruthy();
    for (const idea of placeStrings.presets) expect(button(idea)).toBeTruthy();
    expect(screen.queryByRole('button', { name: d.delete })).toBeNull();
  });

  it('saves the walker’s own words at the spot, then closes and says what was done', async () => {
    const done: string[] = [];
    const closed = open((outcome) => done.push(outcome));
    type('  Gate that sticks  ');
    fireEvent.click(button(d.save));
    await waitFor(() => expect(closed).toEqual(['closed']));
    expect(done).toEqual(['saved']);
    const rows = await db.places.toArray();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ label: 'Gate that sticks', lat: 51.4612, lng: -0.1478 });
  });

  it('fills the field from an idea in one tap, and saves it', async () => {
    const closed = open();
    fireEvent.click(button('Good bin'));
    expect(labelField().value).toBe('Good bin');
    expect(button('Good bin').getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(button(d.save));
    await waitFor(() => expect(closed).toHaveLength(1));
    expect((await db.places.toArray())[0]!.label).toBe('Good bin');
  });

  it('will not save without a name, and says so', async () => {
    const closed = open();
    type('   ');
    fireEvent.click(button(d.save));
    expect((await screen.findByRole('alert')).textContent).toBe(d.empty);
    expect(closed).toEqual([]);
    expect(await db.places.count()).toBe(0);
    // Typing clears the message.
    type('Cafe');
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(''));
  });

  it('Cancel closes without saving', async () => {
    const closed = open();
    type('Cafe');
    fireEvent.click(button(d.cancel));
    expect(closed).toEqual(['closed']);
    expect(await db.places.count()).toBe(0);
  });
});

describe('PlaceDialog: a place the walker has', () => {
  const place = { id: 'p1', lat: 51.46, lng: -0.14, label: 'Good bin', createdAt: 1 };
  async function open() {
    await db.places.put(place);
    await loadPlaces(db);
    const closed: string[] = [];
    const done: string[] = [];
    render(
      <PlaceDialog
        target={{ kind: 'edit', place }}
        onClose={() => closed.push('closed')}
        onDone={(outcome) => done.push(outcome)}
      />,
    );
    return { closed, done };
  }

  it('shows its label, and changing it keeps the position', async () => {
    const { done } = await open();
    expect(labelField().value).toBe('Good bin');
    type('Bin with bags');
    fireEvent.click(button(d.save));
    await waitFor(() => expect(done).toEqual(['updated']));
    expect(await db.places.get('p1')).toEqual({ ...place, label: 'Bin with bags' });
  });

  it('asks again before it deletes, and Keep leaves it alone', async () => {
    const { closed } = await open();
    fireEvent.click(button(d.delete));
    expect(screen.getByText(d.confirmDelete)).toBeTruthy();
    fireEvent.click(button(d.keep));
    expect(screen.queryByText(d.confirmDelete)).toBeNull();
    expect(await db.places.count()).toBe(1);
    expect(closed).toEqual([]);
  });

  it('deletes after the second tap', async () => {
    const { closed, done } = await open();
    fireEvent.click(button(d.delete));
    fireEvent.click(
      within(screen.getByTestId('place-delete-confirm')).getByRole('button', { name: d.delete }),
    );
    await waitFor(() => expect(done).toEqual(['deleted']));
    expect(closed).toEqual(['closed']);
    expect(await db.places.count()).toBe(0);
  });
});

function Tools() {
  const tools = usePlaceTools();
  return (
    <>
      <button type="button" onClick={() => tools.addAt({ lat: 51.46, lng: -0.14 })}>
        drop
      </button>
      <button type="button" onClick={() => tools.mapProps.onPlacePress('p1')}>
        tap
      </button>
      <output data-testid="count">{tools.places.length}</output>
      {tools.dialog}
    </>
  );
}

describe('usePlaceTools', () => {
  it('opens the dialog for a spot or a tapped place, and says what happened in a live region', async () => {
    await db.places.put({ id: 'p1', lat: 51.46, lng: -0.14, label: 'Good bin', createdAt: 1 });
    render(<Tools />);
    await waitFor(() => expect(screen.getByTestId('count').textContent).toBe('1'));
    fireEvent.click(screen.getByText('drop'));
    expect(screen.getByRole('dialog', { name: d.addTitle })).toBeTruthy();
    type('Cafe');
    fireEvent.click(button(d.save));
    await waitFor(() => expect(screen.getByTestId('place-live').textContent).toBe('Place saved.'));
    expect(screen.getByTestId('count').textContent).toBe('2');
    fireEvent.click(screen.getByText('tap'));
    expect(screen.getByRole('dialog', { name: d.editTitle })).toBeTruthy();
    expect(labelField().value).toBe('Good bin');
  });
});

describe('usePlaces', () => {
  function Count() {
    const { places, loaded } = usePlaces();
    return <output data-testid="n">{loaded ? places.length : 'loading'}</output>;
  }

  it('reads the database on first use and follows later changes', async () => {
    await db.places.put({ id: 'p1', lat: 51.46, lng: -0.14, label: 'Good bin', createdAt: 1 });
    render(<Count />);
    await waitFor(() => expect(screen.getByTestId('n').textContent).toBe('1'));
    await db.places.put({ id: 'p2', lat: 51.47, lng: -0.15, label: 'Cafe', createdAt: 2 });
    await act(async () => void (await loadPlaces(db)));
    expect(screen.getByTestId('n').textContent).toBe('2');
  });
});

describe('PlacesSection (Settings)', () => {
  it('says there are none yet', async () => {
    render(<PlacesSection />);
    expect(screen.getByRole('heading', { name: placeStrings.settings.title })).toBeTruthy();
    expect(await screen.findByTestId('places-empty')).toBeTruthy();
    // It says what is kept and where, and how places reach a GPX file.
    expect(screen.getByText(/stay on this phone/)).toBeTruthy();
    expect(screen.getByText(/150 m/)).toBeTruthy();
  });

  it('lists each place with a way to edit it, and deleting one updates the list', async () => {
    await db.places.bulkPut([
      { id: 'p2', lat: 51.47, lng: -0.15, label: 'Dog-friendly cafe', createdAt: 2 },
      { id: 'p1', lat: 51.46, lng: -0.14, label: 'Good bin', createdAt: 1 },
    ]);
    render(<PlacesSection />);
    const list = await screen.findByRole('list', { name: placeStrings.settings.listLabel });
    expect(
      within(list)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual(['Good bin', 'Dog-friendly cafe']);
    expect(screen.getByTestId('places-count').textContent).toBe('2 places');
    fireEvent.click(screen.getByRole('button', { name: placeStrings.settings.edit('Good bin') }));
    fireEvent.click(button(d.delete));
    fireEvent.click(
      within(screen.getByTestId('place-delete-confirm')).getByRole('button', { name: d.delete }),
    );
    await waitFor(() => expect(screen.getByTestId('places-count').textContent).toBe('1 place'));
    expect(await db.places.count()).toBe(1);
    // The row and its edit button have gone: focus lands on the section's heading (A1, 2.4.3).
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('heading', { name: placeStrings.settings.title }),
      ),
    );
  });

  it('opens a place that is added later, but not the ones that were there', async () => {
    await db.places.put({ id: 'p1', lat: 51.46, lng: -0.14, label: 'Good bin', createdAt: 1 });
    render(<PlacesSection />);
    const list = await screen.findByRole('list', { name: placeStrings.settings.listLabel });
    expect(list.querySelector('li')?.hasAttribute('data-grow')).toBe(false);
    await act(async () => {
      await savePlace({ lat: 51.47, lng: -0.15, label: 'Gate sticks' });
    });
    const rows = await within(list).findAllByRole('listitem');
    expect(rows.map((li) => li.textContent)).toEqual(['Good bin', 'Gate sticks']);
    expect(rows[0]!.hasAttribute('data-grow')).toBe(false);
    expect(rows[1]!.hasAttribute('data-grow')).toBe(true);
  });
});
