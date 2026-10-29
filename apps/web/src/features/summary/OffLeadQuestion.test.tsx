import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { API_BASE } from '../../lib/api/client';
import { OffLeadQuestion, reportablePark, sendReport } from './OffLeadQuestion';
import { localDate, markReported, REPORTED_KEY, reportedToday } from './reportedToday';

const PARK = 'osm:w4242';
const posted: { url: string; body: Record<string, unknown> }[] = [];

function stubWorker(status: number) {
  posted.length = 0;
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    posted.push({ url: String(input), body: JSON.parse(String(init?.body)) as never });
    return status === 201
      ? Response.json({ parkId: PARK, yes: 1, no: 0, unsure: 0 }, { status })
      : Response.json(
          { error: 'conflict', message: 'This park has had enough reports for today.' },
          { status },
        );
  });
}

beforeEach(() => {
  localStorage.removeItem(REPORTED_KEY);
  stubWorker(201);
});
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

  it('sends the park id and the answer only (no install id), then thanks', async () => {
    render(<OffLeadQuestion parkIds={[PARK]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Not sure' }));
    expect((await screen.findByTestId('report-thanks')).textContent).toBe(
      'Thanks, that helps the next walker.',
    );
    expect(posted).toHaveLength(1);
    expect(posted[0]!.url).toBe(`${API_BASE}/reports`);
    expect(posted[0]!.body).toEqual({ parkId: PARK, answer: 'unsure' });
    expect(reportedToday(PARK)).toBe(true);
  });

  it('does not ask about a park already reported today on this phone', () => {
    markReported(PARK);
    const { container } = render(<OffLeadQuestion parkIds={[PARK]} />);
    expect(container.innerHTML).toBe('');
  });

  it('stops a second report of the same park the same day, without a request', async () => {
    expect(await sendReport(PARK, 'yes')).toBe('sent');
    expect(await sendReport(PARK, 'no')).toBe('duplicate');
    expect(posted).toHaveLength(1);
    // Another park the same day is still asked about.
    expect(await sendReport('osm:w5', 'no')).toBe('sent');
    expect(posted).toHaveLength(2);
  });

  it('takes a 409 (the park is full today) calmly: no error, a quiet line, never asked again today', async () => {
    stubWorker(409);
    render(<OffLeadQuestion parkIds={[PARK]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Yes' }));
    const full = await screen.findByTestId('report-full');
    expect(full.textContent).toBe(
      'Plenty of walkers have answered for this park today. Thanks all the same.',
    );
    expect(screen.getByTestId('report-live').textContent).toBe(full.textContent);
    expect(screen.queryByTestId('off-lead-question')).toBeNull();
    expect(screen.queryByText(/Couldn't send/)).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(full.parentElement));
    // Remembered, so it isn't asked again today and nothing more is sent.
    expect(reportedToday(PARK)).toBe(true);
    cleanup();
    const { container } = render(<OffLeadQuestion parkIds={[PARK]} />);
    expect(container.innerHTML).toBe('');
    expect(await sendReport(PARK, 'no')).toBe('duplicate');
    expect(posted).toHaveLength(1);
  });

  it('sendReport says full on a 409 and failed on a 429 (a spent global cap: try again)', async () => {
    stubWorker(409);
    expect(await sendReport(PARK, 'yes')).toBe('full');
    localStorage.removeItem(REPORTED_KEY);
    stubWorker(429);
    expect(await sendReport(PARK, 'yes')).toBe('failed');
    expect(reportedToday(PARK)).toBe(false);
  });

  it('keeps the question and says so when the report could not be sent', async () => {
    vi.stubGlobal('fetch', async () => new Response('{}', { status: 500 }));
    render(<OffLeadQuestion parkIds={[PARK]} />);
    fireEvent.click(screen.getByRole('button', { name: 'No' }));
    await waitFor(() =>
      expect(screen.getByTestId('report-live').textContent).toBe("Couldn't send that. Try again."),
    );
    expect(screen.getByRole('button', { name: 'No' })).toBeTruthy();
    // Not sent, so not remembered: the walker can try again.
    expect(reportedToday(PARK)).toBe(false);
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

describe('reportedToday', () => {
  beforeEach(() => localStorage.removeItem(REPORTED_KEY));

  it('is keyed by park and the phone’s own date, and keeps only today', () => {
    const monday = new Date(2026, 9, 26, 23, 59);
    const tuesday = new Date(2026, 9, 27, 0, 1);
    expect(localDate(monday)).toBe('2026-10-26');
    markReported(PARK, monday);
    markReported('osm:w5', monday);
    expect(reportedToday(PARK, monday)).toBe(true);
    expect(reportedToday('osm:w6', monday)).toBe(false);
    // The next day the old record no longer counts, and the next write drops it.
    expect(reportedToday(PARK, tuesday)).toBe(false);
    markReported('osm:w6', tuesday);
    expect(JSON.parse(localStorage.getItem(REPORTED_KEY)!)).toEqual({
      date: '2026-10-27',
      parks: ['osm:w6'],
    });
  });

  it('treats a broken record as empty', () => {
    localStorage.setItem(REPORTED_KEY, '{not json');
    expect(reportedToday(PARK)).toBe(false);
    localStorage.setItem(REPORTED_KEY, JSON.stringify({ date: localDate(), parks: 'x' }));
    expect(reportedToday(PARK)).toBe(false);
  });
});
