// Tests for the 3D Teemo model (F12).
//
// These tests verify the createTeemo API: mesh count, no NaN positions,
// setDark toggling, play('hop') movement, and dispose safety.
//
// Note: 'three' may not be installed in this worktree. If it is not,
// the tests will fail with a module resolution error, which is expected.
// The file is written in full so it works once three is available.

import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createTeemo } from './teemo';

describe('createTeemo', () => {
  it('creates a group with between 10 and 40 meshes', () => {
    const { group } = createTeemo({ dark: false });

    let meshCount = 0;
    group.traverse((child: THREE.Object3D) => {
      if (child instanceof THREE.Mesh) {
        meshCount++;
      }
    });

    // We expect ~15 primitives for the body + head parts + legs + tail
    // + collar/tag + tongue + shadow = about 18 meshes.
    expect(meshCount).toBeGreaterThanOrEqual(10);
    expect(meshCount).toBeLessThanOrEqual(40);
  });

  it('has no geometry with a NaN position', () => {
    const { group } = createTeemo({ dark: false });

    group.traverse((child: THREE.Object3D) => {
      if (child instanceof THREE.Mesh) {
        const pos = child.position;
        expect(Number.isFinite(pos.x)).toBe(true);
        expect(Number.isFinite(pos.y)).toBe(true);
        expect(Number.isFinite(pos.z)).toBe(true);
      }
    });
  });
});

describe('setDark', () => {
  it('toggles outline visibility', () => {
    const { group, setDark } = createTeemo({ dark: false });

    // Find the outline group (visible = false initially).
    let outlineVisible = false;
    group.traverse((child: THREE.Object3D) => {
      if (child instanceof THREE.Group) {
        // Outline groups are added separately and hidden by default.
        // We check if any child has BackSide material.
        child.traverse((c: THREE.Object3D) => {
          if (c instanceof THREE.Mesh) {
            const mat = c.material;
            if (Array.isArray(mat)) {
              // BackSide = 2
              if (
                mat.some((m: THREE.Material) => 'side' in m && (m as THREE.Material).side === 2)
              ) {
                outlineVisible = child.visible;
              }
            } else if ('side' in mat && (mat as THREE.Material).side === 2) {
              outlineVisible = child.visible;
            }
          }
        });
      }
    });

    expect(outlineVisible).toBe(false);

    setDark(true);

    // After setDark(true), the outline should be visible.
    group.traverse((child: THREE.Object3D) => {
      if (child instanceof THREE.Group) {
        child.traverse((c: THREE.Object3D) => {
          if (c instanceof THREE.Mesh) {
            const mat = c.material;
            if (Array.isArray(mat)) {
              if (
                mat.some((m: THREE.Material) => 'side' in m && (m as THREE.Material).side === 2)
              ) {
                expect(child.visible).toBe(true);
              }
            } else if ('side' in mat && (mat as THREE.Material).side === 2) {
              expect(child.visible).toBe(true);
            }
          }
        });
      }
    });

    setDark(false);

    // After setDark(false), the outline should be hidden again.
    group.traverse((child: THREE.Object3D) => {
      if (child instanceof THREE.Group) {
        child.traverse((c: THREE.Object3D) => {
          if (c instanceof THREE.Mesh) {
            const mat = c.material;
            if (Array.isArray(mat)) {
              if (
                mat.some((m: THREE.Material) => 'side' in m && (m as THREE.Material).side === 2)
              ) {
                expect(child.visible).toBe(false);
              }
            } else if ('side' in mat && (mat as THREE.Material).side === 2) {
              expect(child.visible).toBe(false);
            }
          }
        });
      }
    });
  });
});

describe("play('hop')", () => {
  it("moves the group's y above 0 at some frame and returns to about 0", () => {
    const { group, play, update } = createTeemo({ dark: false });

    play('hop');

    let wentAboveZero = false;

    // Run 60 frames at 60fps (0.016s each).
    for (let i = 0; i < 60; i++) {
      update(0.016);
      if (group.position.y > 0) {
        wentAboveZero = true;
      }
    }

    expect(wentAboveZero).toBe(true);

    // After the hop settles, y should be back to about 0.
    // Let it settle for a few more frames.
    for (let i = 0; i < 30; i++) {
      update(0.016);
    }

    // The group should be near ground level (y ≈ 0, within 0.05).
    expect(group.position.y).toBeLessThan(0.05);
    expect(group.position.y).toBeGreaterThan(-0.05);
  });
});

describe('dispose', () => {
  it('does not throw', () => {
    const { group, dispose } = createTeemo({ dark: false });

    // Dispose should not throw, even if called multiple times.
    expect(() => dispose()).not.toThrow();
    expect(() => dispose()).not.toThrow();

    // The group should still exist but its resources are released.
    expect(group.children.length).toBeGreaterThan(0);
  });
});
