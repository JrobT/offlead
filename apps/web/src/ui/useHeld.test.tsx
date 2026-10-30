import { renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useHeld } from './useHeld';

describe('useHeld', () => {
  it('returns the value while there is one, and the last one once it has gone', () => {
    const { result, rerender } = renderHook(({ v }: { v: string | null }) => useHeld(v), {
      initialProps: { v: null as string | null },
    });
    expect(result.current).toBeNull();
    rerender({ v: 'a' });
    expect(result.current).toBe('a');
    rerender({ v: null });
    expect(result.current).toBe('a');
    rerender({ v: 'b' });
    rerender({ v: null });
    expect(result.current).toBe('b');
  });

  it('does not loop on a value rebuilt each render, when given a key', () => {
    const { result, rerender } = renderHook(
      ({ k }: { k: string | null }) => useHeld(k ? { text: k } : null, k),
      { initialProps: { k: null as string | null } },
    );
    rerender({ k: 'x' });
    rerender({ k: 'x' });
    rerender({ k: null });
    expect(result.current).toEqual({ text: 'x' });
  });
});
