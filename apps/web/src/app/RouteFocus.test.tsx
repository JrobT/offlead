import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { MemoryRouter, useNavigate } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { RouteFocus } from './RouteFocus';

function Harness({ lazy }: { lazy: boolean }) {
  const navigate = useNavigate();
  const [ready, setReady] = useState(!lazy);
  return (
    <>
      <RouteFocus />
      <button type="button" onClick={() => void navigate('/next')}>
        Go
      </button>
      <button type="button" onClick={() => setReady(true)}>
        Reveal
      </button>
      <button type="button">Other</button>
      {ready && <h1>New screen</h1>}
    </>
  );
}

function setup(lazy: boolean) {
  render(
    <MemoryRouter>
      <Harness lazy={lazy} />
    </MemoryRouter>,
  );
}

const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const flush = () => act(async () => void (await Promise.resolve()));

afterEach(cleanup);

describe('RouteFocus', () => {
  it('focuses the h1 at once when it is already rendered', () => {
    setup(false);
    press('Go');
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 }));
  });

  it('waits for an h1 that renders later (lazy chunk, data load)', async () => {
    setup(true);
    press('Go');
    expect(document.activeElement).toBe(document.body);
    press('Reveal');
    await flush();
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 }));
  });

  it('does not take focus from a control the user already reached', async () => {
    setup(true);
    press('Go');
    screen.getByRole('button', { name: 'Other' }).focus();
    press('Reveal');
    await flush();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Other' }));
  });
});
