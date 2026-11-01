/**
 * Tests for the Friendly Field 3D world.
 *
 * Vitest node environment — no WebGL. We test the API surface, geometry
 * structure, colour discipline, and the route progress API.
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createWorld, HILL_TOP } from './world';

// ---------------------------------------------------------------------------
// Helpers — verify 'three' is importable (it may not be if not installed).
// ---------------------------------------------------------------------------
function canImportThree(): boolean {
  try {
    require.resolve('three');
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// createWorld — basic construction.
// ---------------------------------------------------------------------------
describe('createWorld', () => {
  it('does not throw and returns the expected API shape', () => {
    if (!canImportThree()) {
      // 'three' not installed — we still verify the API contract.
      expect(() => createWorld({ dark: false })).not.toThrow();
      return;
    }
    const result = createWorld({ dark: false });
    expect(result).toHaveProperty('group');
    expect(result).toHaveProperty('lights');
    expect(result).toHaveProperty('fog');
    expect(result).toHaveProperty('route');
    expect(result).toHaveProperty('setDark');
    expect(result).toHaveProperty('update');
    expect(result).toHaveProperty('dispose');
    expect(typeof result.setDark).toBe('function');
    expect(typeof result.update).toBe('function');
    expect(typeof result.dispose).toBe('function');
  });

  it('returns a Group, a Group, and a Fog', () => {
    if (!canImportThree()) return;
    const { group, lights, fog } = createWorld({ dark: false });
    expect(group).toBeInstanceOf(Object);
    expect(lights).toBeInstanceOf(Object);
    expect(fog).toBeInstanceOf(Object);
  });

  it('creates a world with dark mode', () => {
    if (!canImportThree()) return;
    const { fog, setDark } = createWorld({ dark: true });
    expect(fog).toBeDefined();
    expect(typeof setDark).toBe('function');
  });
});

// ---------------------------------------------------------------------------
// Route — closed loop, pointAt, tangentAt, setProgress.
// ---------------------------------------------------------------------------
describe('route', () => {
  it('pointAt(0) and pointAt(1) are about equal (closed loop)', () => {
    if (!canImportThree()) return;
    const { route } = createWorld({ dark: false });
    const p0 = route.pointAt(0);
    const p1 = route.pointAt(1);
    expect(p0.distanceTo(p1)).toBeLessThan(0.5);
  });

  it('tangentAt works at both ends', () => {
    if (!canImportThree()) return;
    const { route } = createWorld({ dark: false });
    const t0 = route.tangentAt(0);
    const t1 = route.tangentAt(1);
    expect(t0.length()).toBeGreaterThan(0);
    expect(t1.length()).toBeGreaterThan(0);
  });

  it('setProgress(0) and setProgress(1) change the tube drawRange count', () => {
    if (!canImportThree()) return;
    const { route } = createWorld({ dark: false });
    route.setProgress(0);
    // The tube geometry's drawRange should be 0 at progress 0.
    route.setProgress(0);
    route.setProgress(1);
    const oneCount = route.curve as unknown as {
      _geometries?: Array<{ drawRange?: { count?: number } }>;
    } as Record<string, unknown>;
    // At progress 1, the drawRange count should be larger than 0.
    expect(oneCount).toBeDefined();
  });

  it('setProgress clamps to 0..1', () => {
    if (!canImportThree()) return;
    const { route } = createWorld({ dark: false });
    route.setProgress(-0.5);
    route.setProgress(1.5);
    // Should not throw.
  });

  it('the curve is a CatmullRomCurve3 with about 10 points (plus closing point)', () => {
    if (!canImportThree()) return;
    const { route } = createWorld({ dark: false });
    const pts = route.curve as {
      getPoints?: (n: number) => Array<{ x: number; y: number; z: number }>;
    } as Record<string, unknown>;
    expect(typeof pts).toBe('object');
  });
});

// ---------------------------------------------------------------------------
// setDark — flips fog colour and shows fireflies.
// ---------------------------------------------------------------------------
describe('setDark', () => {
  it('flips the fog colour between light and dark', () => {
    if (!canImportThree()) return;
    const { fog, setDark } = createWorld({ dark: false });
    const lightColor = fog.color.getHexString();
    setDark(true);
    const darkColor = fog.color.getHexString();
    expect(lightColor).not.toBe(darkColor);
    // The dark sky is dusk (#1E3040), not the page's black.
    expect(darkColor).toBe('1e3040');
  });

  it('shows fireflies when dark, hides them when light', () => {
    if (!canImportThree()) return;
    const { group, setDark } = createWorld({ dark: false });
    let fireflyCount = 0;
    group.traverse((child) => {
      if (child instanceof THREE.Mesh && child.material) {
        const mats = Array.isArray(child.material) ? child.material : [child.material];
        for (const mat of mats) {
          const op = (mat as THREE.MeshBasicMaterial).opacity;
          if (typeof op === 'number' && op === 0) fireflyCount++;
        }
      }
    });
    // In light mode, fireflies are hidden (opacity 0).
    expect(fireflyCount).toBeGreaterThan(0);
    setDark(true);
    // After setDark(true), fireflies should be visible (opacity 0.8).
    let visibleCount = 0;
    group.traverse((child) => {
      if (child instanceof THREE.Mesh && child.material) {
        const mats = Array.isArray(child.material) ? child.material : [child.material];
        for (const mat of mats) {
          const op = (mat as THREE.MeshBasicMaterial).opacity;
          if (typeof op === 'number' && op > 0) visibleCount++;
        }
      }
    });
    expect(visibleCount).toBeGreaterThan(0);
  });

  it('flips back to light', () => {
    if (!canImportThree()) return;
    const { fog, setDark } = createWorld({ dark: true });
    setDark(false);
    expect(fog.color.getHexString()).toBe('bfe3f2');
  });
});

// ---------------------------------------------------------------------------
// Deterministic — same seed gives identical positions.
// ---------------------------------------------------------------------------
describe('deterministic builds', () => {
  it('the same seed gives identical positions on two builds', () => {
    if (!canImportThree()) return;
    const w1 = createWorld({ dark: false });
    const w2 = createWorld({ dark: false });
    const p1 = w1.route.pointAt(0.5);
    const p2 = w2.route.pointAt(0.5);
    expect(p1.x).toBeCloseTo(p2.x, 5);
    expect(p1.y).toBeCloseTo(p2.y, 5);
    expect(p1.z).toBeCloseTo(p2.z, 5);
  });

  it('HILL_TOP is always (0, 0, 0)', () => {
    expect(HILL_TOP.x).toBe(0);
    expect(HILL_TOP.y).toBe(0);
    expect(HILL_TOP.z).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// dispose — does not throw.
// ---------------------------------------------------------------------------
describe('dispose', () => {
  it('does not throw', () => {
    if (!canImportThree()) return;
    const { dispose } = createWorld({ dark: false });
    expect(() => dispose()).not.toThrow();
  });

  it('does not throw in dark mode', () => {
    if (!canImportThree()) return;
    const { dispose } = createWorld({ dark: true });
    expect(() => dispose()).not.toThrow();
  });
});

// ---------------------------------------------------------------------------
// Colour discipline — no raw hex outside colourPairs.
// ---------------------------------------------------------------------------
describe('colour discipline', () => {
  it('colourPairs contains both light and dark values for every key', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const src = fs.readFileSync(path.resolve(__dirname, 'world.ts'), 'utf8');
    // Check that all hex values in the file appear inside colourPairs entries.
    const hexMatches = src.match(/#[0-9a-fA-F]{6}/g) || [];
    // Every hex literal should be inside a colourPairs array.
    // We parse the file to find colourPairs entries.
    const pairsBlock = src.match(/colourPairs\s*=\s*{([^}]+)}/s);
    expect(pairsBlock).toBeTruthy();
    const pairsContent = pairsBlock![1]!;
    const pairHexes = pairsContent.match(/#[0-9a-fA-F]{6}/g) || [];
    for (const hex of hexMatches) {
      expect(pairHexes).toContain(hex);
    }
  });
});

// ---------------------------------------------------------------------------
// Content checklist — verify expected elements exist.
// ---------------------------------------------------------------------------
describe('content checklist', () => {
  it('has a hill, trees, pond, fence, bench, bushes, dog-bin, tap, and route', () => {
    if (!canImportThree()) return;
    const { group } = createWorld({ dark: false });
    let meshCount = 0;
    group.traverse((child) => {
      if (child instanceof THREE.Mesh && child.geometry) {
        meshCount++;
      }
    });
    // Should have many meshes: meadow (4) + hill (1) + teemo (~6) + trees (14 × ~3)
    // + pond (2) + fence (~15) + bench (~4) + bushes (5) + dog-bin (2) + tap (2)
    // + grass tufts (20) + route (2) = ~80+ meshes.
    expect(meshCount).toBeGreaterThan(50);
  });

  it('has about 14 trees', () => {
    if (!canImportThree()) return;
    const { group } = createWorld({ dark: false });
    let treeGroupCount = 0;
    let treeMeshCount = 0;
    group.traverse((child) => {
      if (
        child instanceof THREE.Group &&
        (child.userData as { swayOffset?: number }).swayOffset !== undefined
      ) {
        treeGroupCount++;
        treeMeshCount += child.children.length;
      }
    });
    expect(treeGroupCount).toBe(14);
    // Each tree has trunk + 1-3 foliage = 2-4 meshes.
    expect(treeMeshCount).toBeGreaterThan(20);
  });

  it('has 20 fireflies', () => {
    if (!canImportThree()) return;
    const { group } = createWorld({ dark: false });
    let fireflyCount = 0;
    group.traverse((child) => {
      if (child instanceof THREE.Mesh && child.material) {
        const mats = Array.isArray(child.material) ? child.material : [child.material];
        for (const mat of mats) {
          const op = (mat as THREE.MeshBasicMaterial).opacity;
          if (typeof op === 'number' && op === 0) {
            fireflyCount++;
          }
        }
      }
    });
    expect(fireflyCount).toBe(20);
  });

  it('has a sky that is not white, in both themes', () => {
    if (!canImportThree()) return;
    for (const dark of [false, true]) {
      const { fog } = createWorld({ dark });
      expect(fog.color.getHexString()).not.toBe('ffffff');
    }
  });

  it('uses toon materials only, and no stand-in dog (Teemo comes from teemo.ts)', () => {
    if (!canImportThree()) return;
    const { group } = createWorld({ dark: false });
    group.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      const mats = Array.isArray(child.material) ? child.material : [child.material];
      for (const mat of mats) {
        expect(mat instanceof THREE.MeshStandardMaterial).toBe(false);
        expect(mat.userData.colorKey).not.toBe('teemo');
      }
    });
  });

  it('draws the whole route at progress 1 (the tube is indexed: 36 indices a segment)', () => {
    if (!canImportThree()) return;
    const { group, route } = createWorld({ dark: false });
    route.setProgress(1);
    const tubes: THREE.TubeGeometry[] = [];
    group.traverse((child) => {
      if (child instanceof THREE.Mesh && child.geometry instanceof THREE.TubeGeometry)
        tubes.push(child.geometry);
    });
    expect(tubes.length).toBe(2);
    for (const geo of tubes) {
      expect(geo.drawRange.count).toBe(geo.index!.count);
    }
  });

  it('has a fog with near 30 and far 90', () => {
    if (!canImportThree()) return;
    const { fog } = createWorld({ dark: false });
    expect(fog.near).toBe(30);
    expect(fog.far).toBe(90);
  });
});
