import { MotionGlobalConfig } from 'motion/react';
import { afterEach, describe, expect, it } from 'vitest';
import { mapMs } from '../lib/map/motion';
import { installE2eMotion } from './e2eMotion';
import {
  E2E_MOTION_ATTRIBUTE,
  E2E_MOTION_FAST,
  E2E_MOTION_KEY,
  fastMotionOn,
} from './e2eMotionFlag';

// The e2e suite's fast motion (DESIGN.md §5, E1): on only with its flag, and then the map's motion
// takes 1 ms. Production never runs it (main.tsx guards it with import.meta.env.DEV).

const html = document.documentElement;

afterEach(() => {
  localStorage.clear();
  html.removeAttribute(E2E_MOTION_ATTRIBUTE);
  for (const style of document.head.querySelectorAll('style')) style.remove();
  MotionGlobalConfig.skipAnimations = false;
});

describe('installE2eMotion', () => {
  it('does nothing without the flag: real users get real motion', () => {
    installE2eMotion();
    expect(fastMotionOn()).toBe(false);
    expect(document.head.querySelector('style')).toBeNull();
    expect(MotionGlobalConfig.skipAnimations).toBeFalsy();
    expect(mapMs(600)).toBe(600);
  });

  it('ignores any other value of the flag', () => {
    localStorage.setItem(E2E_MOTION_KEY, 'slow');
    installE2eMotion();
    expect(fastMotionOn()).toBe(false);
  });

  it('with the flag: marks <html>, ends CSS motion, skips Motion and shortens the map', () => {
    localStorage.setItem(E2E_MOTION_KEY, E2E_MOTION_FAST);
    installE2eMotion();
    expect(html.getAttribute(E2E_MOTION_ATTRIBUTE)).toBe(E2E_MOTION_FAST);
    const css = document.head.querySelector('style')?.textContent ?? '';
    expect(css).toContain('animation-duration: 0s !important');
    expect(css).toContain('transition-duration: 0s !important');
    expect(css).toContain('--ol-spring-pop: 1ms linear');
    expect(MotionGlobalConfig.skipAnimations).toBe(true);
    expect(mapMs(1600)).toBe(1);
    expect(mapMs(0)).toBe(0);
  });

  it('installs once', () => {
    localStorage.setItem(E2E_MOTION_KEY, E2E_MOTION_FAST);
    installE2eMotion();
    installE2eMotion();
    expect(document.head.querySelectorAll('style')).toHaveLength(1);
  });
});
