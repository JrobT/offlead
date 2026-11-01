import { describe, expect, it } from 'vitest';
import { FRAME_BUDGET_MS, isSoftwareRenderer, isTooSlow, sceneBlockedReason } from './capability';

const capable = { reducedMotion: false, saveData: false, hasWebGL: true };

describe('sceneBlockedReason', () => {
  it('lets a capable device run the scene', () => {
    expect(sceneBlockedReason(capable)).toBeNull();
    expect(
      sceneBlockedReason({ ...capable, cores: 8, memoryGb: 4, renderer: 'Mali-G52 MC2' }),
    ).toBeNull();
  });

  it('blocks reduced motion, save-data and no WebGL, even when forced', () => {
    expect(sceneBlockedReason({ ...capable, reducedMotion: true }, true)).toBe('reduced-motion');
    expect(sceneBlockedReason({ ...capable, saveData: true }, true)).toBe('save-data');
    expect(sceneBlockedReason({ ...capable, hasWebGL: false }, true)).toBe('no-webgl');
  });

  it('blocks weak devices: few cores, little memory, a software renderer', () => {
    expect(sceneBlockedReason({ ...capable, cores: 2 })).toBe('weak-cpu');
    expect(sceneBlockedReason({ ...capable, memoryGb: 2 })).toBe('low-memory');
    expect(sceneBlockedReason({ ...capable, renderer: 'ANGLE (Google, SwiftShader)' })).toBe(
      'software-renderer',
    );
  });

  it('force skips only the weak-device checks', () => {
    expect(sceneBlockedReason({ ...capable, cores: 1, renderer: 'llvmpipe' }, true)).toBeNull();
  });

  it('does not guess when the browser reports nothing', () => {
    expect(sceneBlockedReason({ ...capable, cores: undefined, memoryGb: undefined })).toBeNull();
  });
});

describe('isSoftwareRenderer', () => {
  it('knows the software renderers', () => {
    for (const name of ['SwiftShader', 'llvmpipe (LLVM 15)', 'Microsoft Basic Render Driver']) {
      expect(isSoftwareRenderer(name)).toBe(true);
    }
    expect(isSoftwareRenderer('Adreno (TM) 619')).toBe(false);
    expect(isSoftwareRenderer(undefined)).toBe(false);
  });
});

describe('isTooSlow', () => {
  it('judges the median frame gap against the 24 ms budget', () => {
    expect(isTooSlow([])).toBe(false);
    expect(isTooSlow(new Array(20).fill(16.7))).toBe(false);
    expect(isTooSlow(new Array(20).fill(FRAME_BUDGET_MS + 10))).toBe(true);
  });

  it('ignores a few hitches', () => {
    const gaps = new Array(30).fill(16.7);
    gaps[3] = 200;
    gaps[10] = 150;
    expect(isTooSlow(gaps)).toBe(false);
  });
});
