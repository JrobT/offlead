/**
 * Tests for cameraRails.ts — pure math, no Three.js.
 *
 * Verifies poseAt boundary behaviour, monotonic continuity, clamping, and
 * scrollProgress edge cases.
 */
import { describe, expect, it } from 'vitest';
import { BEATS, POSES, poseAt, scrollProgress } from './cameraRails';

/* ── Constants ─────────────────────────────────────────────────────── */

describe('cameraRails', () => {
  it('exports exactly 8 poses', () => {
    expect(BEATS).toBe(8);
    expect(POSES.length).toBe(8);
  });
});

/* ── poseAt boundary values ────────────────────────────────────────── */

describe('poseAt', () => {
  it('poseAt(0) equals POSES[0]', () => {
    const p = poseAt(0);
    expect(p.pos).toEqual(POSES[0]!.pos);
    expect(p.look).toEqual(POSES[0]!.look);
    expect(p.fov).toBe(POSES[0]!.fov);
  });

  it('poseAt(1) equals the last pose', () => {
    const last = POSES[POSES.length - 1]!;
    const p = poseAt(1);
    expect(p.pos).toEqual(last.pos);
    expect(p.look).toEqual(last.look);
    expect(p.fov).toBe(last.fov);
  });

  it('clamps negative input to the first pose', () => {
    const p = poseAt(-0.5);
    expect(p.pos).toEqual(POSES[0]!.pos);
    expect(p.look).toEqual(POSES[0]!.look);
  });

  it('clamps out-of-range positive input to the last pose', () => {
    const last = POSES[POSES.length - 1]!;
    const p = poseAt(2);
    expect(p.pos).toEqual(last.pos);
    expect(p.look).toEqual(last.look);
  });
});

/* ── Monotonic continuity ───────────────────────────────────────────── */

describe('poseAt continuity', () => {
  it('max step between poseAt(i/1000) and poseAt((i+1)/1000) is small (< 0.5 per axis)', () => {
    const maxStep = 0.5;
    for (let i = 0; i < 1000; i++) {
      const a = poseAt(i / 1000);
      const b = poseAt((i + 1) / 1000);
      for (let axis = 0; axis < 3; axis++) {
        const dx = Math.abs(a.pos[axis]! - b.pos[axis]!);
        const dy = Math.abs(a.look[axis]! - b.look[axis]!);
        expect(dx).toBeLessThan(maxStep);
        expect(dy).toBeLessThan(maxStep);
      }
    }
  });
});

/* ── scrollProgress edge cases ──────────────────────────────────────── */

describe('scrollProgress', () => {
  it('returns 0 when docHeight equals viewportHeight', () => {
    expect(scrollProgress(0, 800, 800)).toBe(0);
  });

  it('returns 0 when scrollY is 0', () => {
    expect(scrollProgress(0, 2000, 600)).toBe(0);
  });

  it('returns 1 when scrollY reaches maxScroll', () => {
    expect(scrollProgress(1400, 2000, 600)).toBe(1);
  });

  it('clamps scrollY above maxScroll to 1', () => {
    expect(scrollProgress(3000, 2000, 600)).toBe(1);
  });

  it('clamps negative scrollY to 0', () => {
    expect(scrollProgress(-100, 2000, 600)).toBe(0);
  });

  it('returns a value between 0 and 1 for in-range scroll', () => {
    const p = scrollProgress(700, 2000, 600);
    expect(p).toBeGreaterThan(0);
    expect(p).toBeLessThan(1);
  });
});
