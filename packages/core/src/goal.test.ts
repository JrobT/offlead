import { describe, expect, it } from 'vitest';
import { goalToDistance } from './goal';

describe('goalToDistance', () => {
  it('turns 40 minutes into a 2.88 km target', () => {
    expect(goalToDistance({ kind: 'time', minutes: 40 }).target).toBe(2880);
  });

  it('turns 5,000 steps into a 3.5 km target', () => {
    expect(goalToDistance({ kind: 'steps', steps: 5000 }).target).toBe(3500);
  });

  it('accepts ±10% around the target', () => {
    const { min, max } = goalToDistance({ kind: 'time', minutes: 40 });
    expect(min).toBeCloseTo(2592);
    expect(max).toBeCloseTo(3168);
  });
});
