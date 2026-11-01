import { describe, expect, it, vi } from 'vitest';
import { afterFirstPaint, decideMap, startMaps } from './mapLoader';

const capable = { saveData: false, hasWebGL: true, reducedMotion: false };

describe('decideMap', () => {
  it('returns mode live with no reason for a capable device', () => {
    const result = decideMap({ ...capable, reducedMotion: false });
    expect(result).toEqual({ mode: 'live', reason: null });
  });

  it('returns mode still when reducedMotion is true', () => {
    const result = decideMap({ ...capable, reducedMotion: true });
    expect(result).toEqual({ mode: 'still', reason: null });
  });

  it('returns poster with save-data reason even when reducedMotion is true', () => {
    const result = decideMap({ ...capable, saveData: true, reducedMotion: true });
    expect(result).toEqual({ mode: 'poster', reason: 'save-data' });
  });

  it('returns poster with no-webgl reason', () => {
    const result = decideMap({ ...capable, hasWebGL: false });
    expect(result).toEqual({ mode: 'poster', reason: 'no-webgl' });
  });

  it('returns poster with weak-cpu reason when cores is 2', () => {
    const result = decideMap({ ...capable, cores: 2 });
    expect(result).toEqual({ mode: 'poster', reason: 'weak-cpu' });
  });

  it('returns poster with software-renderer reason', () => {
    const result = decideMap({ ...capable, renderer: 'ANGLE (Google, SwiftShader)' });
    expect(result).toEqual({ mode: 'poster', reason: 'software-renderer' });
  });

  it('force=true skips weak-device checks and returns live', () => {
    const result = decideMap({ ...capable, renderer: 'ANGLE (Google, SwiftShader)' }, true);
    expect(result).toEqual({ mode: 'live', reason: null });
  });

  it('save-data with force=true is still poster', () => {
    const result = decideMap({ ...capable, saveData: true }, true);
    expect(result).toEqual({ mode: 'poster', reason: 'save-data' });
  });
});

describe('startMaps', () => {
  it('calls onFail once with load-failed when load() rejects', async () => {
    const onFail = vi.fn();
    const sections = [{ el: {} as HTMLElement, options: {} }];
    const result = await startMaps(sections, {
      load: () => Promise.reject(new Error('no module')),
      onFail,
    });
    expect(onFail).toHaveBeenCalledTimes(1);
    expect(onFail).toHaveBeenCalledWith('load-failed');
    expect(result).toEqual([null]);
  });

  it('calls onFail with no-webgl2 when livingMap resolves null', async () => {
    const onFail = vi.fn();
    const sections = [{ el: {} as HTMLElement, options: {} }];
    const result = await startMaps(sections, {
      load: () =>
        Promise.resolve({
          livingMap: async () => null,
        }),
      onFail,
    });
    expect(onFail).toHaveBeenCalledTimes(1);
    expect(onFail).toHaveBeenCalledWith('no-webgl2');
    expect(result).toEqual([null]);
  });

  it('calls onFail with map-error when livingMap throws', async () => {
    const onFail = vi.fn();
    const sections = [{ el: {} as HTMLElement, options: {} }];
    const result = await startMaps(sections, {
      load: () =>
        Promise.resolve({
          livingMap: async () => {
            throw new Error('shader error');
          },
        }),
      onFail,
    });
    expect(onFail).toHaveBeenCalledTimes(1);
    expect(onFail).toHaveBeenCalledWith('map-error');
    expect(result).toEqual([null]);
  });

  it('returns both maps when livingMap resolves for two sections', async () => {
    const onFail = vi.fn();
    const sections = [
      { el: {} as HTMLElement, options: {} },
      { el: {} as HTMLElement, options: {} },
    ];
    const fakeMap = { setLoop: () => 0, frameGaps: () => [] };
    const result = await startMaps(sections, {
      load: () =>
        Promise.resolve({
          livingMap: async () => fakeMap,
        }),
      onFail,
    });
    expect(onFail).not.toHaveBeenCalled();
    expect(result).toEqual([fakeMap, fakeMap]);
  });
});

describe('afterFirstPaint', () => {
  it('calls fn once when document.readyState is complete and requestIdleCallback exists', () => {
    const fn = vi.fn();
    // jsdom sets document.readyState to 'complete' by default.
    // Replace requestIdleCallback with a vi.fn that calls its argument immediately.
    const w = window as unknown as { requestIdleCallback?: unknown };
    const originalRIC = w.requestIdleCallback;
    w.requestIdleCallback = vi.fn((cb: () => void) => cb());
    afterFirstPaint(fn);
    expect(fn).toHaveBeenCalledTimes(1);
    w.requestIdleCallback = originalRIC;
  });

  it('calls fn once when requestIdleCallback is deleted (fallback to setTimeout)', () => {
    const fn = vi.fn();
    const w = window as unknown as { requestIdleCallback?: unknown };
    const originalRIC = w.requestIdleCallback;
    // Delete requestIdleCallback so the fallback path is taken.
    delete w.requestIdleCallback;
    // Use fake timers so setTimeout does not fire immediately.
    vi.useFakeTimers();
    afterFirstPaint(fn);
    expect(fn).not.toHaveBeenCalled();
    vi.advanceTimersByTime(300);
    expect(fn).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
    w.requestIdleCallback = originalRIC;
  });
});
