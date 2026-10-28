import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { API_BASE } from '../../lib/api/client';
import { useWayHome } from './useWayHome';

// Clapham Common and a point on the way back (London fixtures).
const FROM = { lat: 51.4638, lng: -0.1502 };
const TO = { lat: 51.4588, lng: -0.1475 };
const ROUTE = {
  distanceMeters: 640,
  durationSeconds: 460,
  coordinates: [
    [-0.1502, 51.4638],
    [-0.1475, 51.4588],
  ],
};

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('useWayHome', () => {
  it('starts idle', () => {
    expect(renderHook(() => useWayHome()).result.current.wayHome).toEqual({ status: 'idle' });
  });

  it('idle -> loading -> active, posting only from and to', async () => {
    fetchMock.mockResolvedValue(json(ROUTE));
    const { result } = renderHook(() => useWayHome());
    act(() => result.current.find(FROM, TO));
    expect(result.current.wayHome).toEqual({ status: 'loading' });
    await waitFor(() => expect(result.current.wayHome.status).toBe('active'));
    expect(result.current.wayHome).toEqual({
      status: 'active',
      coordinates: ROUTE.coordinates,
      distanceMeters: 640,
    });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${API_BASE}/route-home`);
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({ from: FROM, to: TO });
    expect(url).not.toMatch(/51\.4|0\.15/);
  });

  it('ignores a second find while one is in flight', async () => {
    fetchMock.mockImplementation(() => new Promise(() => {}));
    const { result } = renderHook(() => useWayHome());
    act(() => result.current.find(FROM, TO));
    act(() => result.current.find(FROM, TO));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('busy (429 with Retry-After) is an error, and retry works', async () => {
    fetchMock
      .mockResolvedValueOnce(
        json({ error: 'rate_limited', message: 'Slow down.' }, 429, { 'Retry-After': '30' }),
      )
      .mockResolvedValueOnce(json(ROUTE));
    const { result } = renderHook(() => useWayHome());
    act(() => result.current.find(FROM, TO));
    await waitFor(() => expect(result.current.wayHome.status).toBe('error'));
    act(() => result.current.find(FROM, TO));
    expect(result.current.wayHome.status).toBe('loading');
    await waitFor(() => expect(result.current.wayHome.status).toBe('active'));
  });

  it('a busy upstream (503) is an error', async () => {
    fetchMock.mockResolvedValue(json({ error: 'upstream_busy', message: 'Busy.' }, 503));
    const { result } = renderHook(() => useWayHome());
    act(() => result.current.find(FROM, TO));
    await waitFor(() => expect(result.current.wayHome.status).toBe('error'));
  });

  it('offline is an error without a request', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const { result } = renderHook(() => useWayHome());
    act(() => result.current.find(FROM, TO));
    await waitFor(() => expect(result.current.wayHome.status).toBe('error'));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('a network failure, a timeout and a bad answer are errors', async () => {
    for (const next of [
      () => Promise.reject(new TypeError('Failed to fetch')),
      () => Promise.reject(Object.assign(new Error('t'), { name: 'TimeoutError' })),
      () => Promise.resolve(json({ nonsense: true })),
      () => Promise.resolve(json({ ...ROUTE, coordinates: [[0, 0]] })),
    ]) {
      fetchMock.mockImplementationOnce(next);
      const { result, unmount } = renderHook(() => useWayHome());
      act(() => result.current.find(FROM, TO));
      await waitFor(() => expect(result.current.wayHome.status).toBe('error'));
      unmount();
    }
  });

  it('gives the request 12 s, then reports an error when the timeout fires', async () => {
    const timeout = new AbortController();
    const spy = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timeout.signal);
    fetchMock.mockImplementation(
      (_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) =>
          init.signal?.addEventListener('abort', () =>
            reject(new DOMException('x', 'TimeoutError')),
          ),
        ),
    );
    const { result } = renderHook(() => useWayHome());
    act(() => result.current.find(FROM, TO));
    expect(spy).toHaveBeenCalledWith(12_000);
    act(() => timeout.abort());
    await waitFor(() => expect(result.current.wayHome.status).toBe('error'));
  });

  it('reset cancels the request and returns to idle; a late answer is dropped', async () => {
    let signal: AbortSignal | undefined;
    let answer: (r: Response) => void = () => {};
    fetchMock.mockImplementation(
      (_url: string, init: RequestInit) =>
        new Promise((resolve) => {
          signal = init.signal ?? undefined;
          answer = resolve;
        }),
    );
    const { result } = renderHook(() => useWayHome());
    act(() => result.current.find(FROM, TO));
    act(() => result.current.reset());
    expect(result.current.wayHome).toEqual({ status: 'idle' });
    expect(signal?.aborted).toBe(true);
    await act(async () => answer(json(ROUTE)));
    expect(result.current.wayHome).toEqual({ status: 'idle' });
    // A fresh lookup works after a reset.
    fetchMock.mockResolvedValue(json(ROUTE));
    act(() => result.current.find(FROM, TO));
    await waitFor(() => expect(result.current.wayHome.status).toBe('active'));
  });

  it('reset from active returns to idle', async () => {
    fetchMock.mockResolvedValue(json(ROUTE));
    const { result } = renderHook(() => useWayHome());
    act(() => result.current.find(FROM, TO));
    await waitFor(() => expect(result.current.wayHome.status).toBe('active'));
    act(() => result.current.reset());
    expect(result.current.wayHome).toEqual({ status: 'idle' });
  });

  it('cancels the request on unmount', () => {
    let signal: AbortSignal | undefined;
    fetchMock.mockImplementation((_url: string, init: RequestInit) => {
      signal = init.signal ?? undefined;
      return new Promise(() => {});
    });
    const { result, unmount } = renderHook(() => useWayHome());
    act(() => result.current.find(FROM, TO));
    unmount();
    expect(signal?.aborted).toBe(true);
  });
});
