import { describe, expect, it } from 'vitest';
import { INTRO_PATH } from '../features/walk/intro';
import { WALKING_PATH } from '../features/walking/paths';
import { currentHint, navigateAs, navKind, type NavChange } from './navTransition';

const change = (
  from: string,
  to: string,
  action: NavChange['action'],
  delta: number | null = null,
) => navKind({ from, to, action, delta });

describe('navKind (DESIGN.md §5, screens)', () => {
  it('a push moves forward; the walking screen rises', () => {
    expect(change('/', '/settings', 'PUSH', 1)).toBe('forward');
    expect(change('/', '/walk/loops', 'PUSH', 1)).toBe('forward');
    expect(change('/walk/loops', WALKING_PATH, 'PUSH', 1)).toBe('walking');
    expect(change('/walks/abc', WALKING_PATH, 'PUSH', 1)).toBe('walking');
  });

  it("history: Back from the left, the browser's Forward from the right", () => {
    expect(change('/settings', '/', 'POP', -1)).toBe('back');
    expect(change('/', '/settings', 'POP', 1)).toBe('forward');
    // An entry without an index (made before the app loaded) counts as Back.
    expect(change('/settings', '/', 'POP', null)).toBe('back');
  });

  it('tab to tab crossfades, whichever way it was asked for', () => {
    expect(change('/', '/stats', 'REPLACE', 0)).toBe('tab');
    expect(change('/stats', '/walks', 'REPLACE', 0)).toBe('tab');
    expect(change('/walks', '/', 'PUSH', 1)).toBe('tab');
  });

  it('a screen replacing itself with a tab goes back up; the intro and the summary move on', () => {
    expect(change('/walk/summary/w1', '/', 'REPLACE', 0)).toBe('back');
    expect(change('/walks/w1', '/walks', 'REPLACE', 0)).toBe('back');
    expect(change(INTRO_PATH, '/', 'REPLACE', 0)).toBe('forward');
    expect(change(WALKING_PATH, '/walk/summary/w1', 'REPLACE', 0)).toBe('forward');
    expect(change('/', WALKING_PATH, 'REPLACE', 0)).toBe('walking');
  });

  it('the same screen with another query does not transition', () => {
    expect(change('/walk/loops', '/walk/loops', 'REPLACE', 0)).toBeNull();
    expect(change('/', '/', 'POP', -1)).toBeNull();
  });

  it('a hint wins, for that one navigation only', () => {
    let seen: ReturnType<typeof currentHint> = null;
    navigateAs('back', () => {
      seen = currentHint();
    });
    expect(seen).toBe('back');
    expect(currentHint()).toBeNull();
    expect(navKind({ from: '/walks', to: '/', action: 'REPLACE', delta: 0 }, 'back')).toBe('back');
    expect(() =>
      navigateAs('back', () => {
        throw new Error('boom');
      }),
    ).toThrow('boom');
    expect(currentHint()).toBeNull();
  });
});
