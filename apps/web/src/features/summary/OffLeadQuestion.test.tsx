import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { API_BASE } from '../../lib/api/client';
import { OffLeadQuestion, reportablePark } from './OffLeadQuestion';

const PARK = 'osm:w4242';
const posted: { url: string; body: Record<string, unknown> }[] = [];

function stubWorker(status: number) {
  posted.length = 0;
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    posted.push({ url: String(input), body: JSON.parse(String(init?.body)) as never });
    return status === 201
      ? Response.json({ parkId: PARK, yes: 1, no: 0, unsure: 0 }, { status })
      : Response.json({ error: 'conflict', message: 'dup' }, { status });
  });
}

beforeEach(() => stubWorker(201));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('reportablePark', () => {
  it('takes the first real park id and skips anything else', () => {
    expect(reportablePark(['park-clapham', PARK, 'osm:w5'])).toBe(PARK);
    expect(reportablePark(['park-clapham'])).toBeUndefined();
  });

  it('skips ids the pipeline never loads (os: sites), so they are never asked about', () => {
    expect(reportablePark(['os:ABC-1', PARK])).toBe(PARK);
    expect(reportablePark(['os:ABC-1'])).toBeUndefined();
  });
});

describe('OffLeadQuestion', () => {
  it('renders nothing when the walk has no reportable park', () => {
    const { container } = render(<OffLeadQuestion parkIds={['park-a']} />);
    expect(container.innerHTML).toBe('');
  });

  it('renders nothing when the only park is an os: id the data does not know', () => {
    const { container } = render(<OffLeadQuestion parkIds={['os:ABC-1']} />);
    expect(container.innerHTML).toBe('');
  });

  it('asks with the park name and three answers', () => {
    render(<OffLeadQuestion parkIds={[PARK]} parkName="Clapham Common" />);
    expect(
      screen.getByRole('heading', { name: 'Was off-lead OK in Clapham Common?' }),
    ).toBeTruthy();
    for (const name of ['Yes', 'No', 'Not sure']) {
      expect(screen.getByRole('button', { name })).toBeTruthy();
    }
  });

  it('sends the park id, the answer and a hashed install id only, then thanks', async () => {
    render(<OffLeadQuestion parkIds={[PARK]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Not sure' }));
    expect((await screen.findByTestId('report-thanks')).textContent).toBe(
      'Thanks, that helps the next walker.',
    );
    expect(posted).toHaveLength(1);
    expect(posted[0]!.url).toBe(`${API_BASE}/reports`);
    expect(Object.keys(posted[0]!.body).sort()).toEqual(['answer', 'installHash', 'parkId']);
    expect(posted[0]!.body).toMatchObject({ parkId: PARK, answer: 'unsure' });
    expect(posted[0]!.body.installHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('handles a 409 silently: no error, no thanks, the question goes away', async () => {
    stubWorker(409);
    const { container } = render(<OffLeadQuestion parkIds={[PARK]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Yes' }));
    await waitFor(() => expect(container.innerHTML).toBe(''));
    expect(screen.queryByText(/Couldn't send/)).toBeNull();
  });

  it('keeps the question and says so when the report could not be sent', async () => {
    vi.stubGlobal('fetch', async () => new Response('{}', { status: 500 }));
    render(<OffLeadQuestion parkIds={[PARK]} />);
    fireEvent.click(screen.getByRole('button', { name: 'No' }));
    await waitFor(() =>
      expect(screen.getByTestId('report-live').textContent).toBe("Couldn't send that. Try again."),
    );
    expect(screen.getByRole('button', { name: 'No' })).toBeTruthy();
  });

  it('moves focus to the thank-you line when the question goes away', async () => {
    render(<OffLeadQuestion parkIds={[PARK]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Yes' }));
    const thanks = await screen.findByTestId('report-thanks');
    await waitFor(() => expect(document.activeElement).toBe(thanks.parentElement));
  });

  it('does not disable the answers while sending, so focus stays put', () => {
    render(<OffLeadQuestion parkIds={[PARK]} />);
    const yes = screen.getByRole('button', { name: 'Yes' });
    yes.focus();
    fireEvent.click(yes);
    expect((yes as HTMLButtonElement).disabled).toBe(false);
    expect(document.activeElement).toBe(yes);
  });
});
