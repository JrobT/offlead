import { afterEach, describe, expect, it } from 'vitest';
import { readRouteTokens, resolveTheme, watchTheme } from './tokens';

describe('theme and tokens', () => {
  afterEach(() => {
    document.documentElement.removeAttribute('data-theme');
    document.documentElement.removeAttribute('style');
  });

  const win = (dark: boolean) => ({
    matchMedia: () =>
      ({
        matches: dark,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      }) as unknown as MediaQueryList,
  });

  it('resolves data-theme first, then the system setting', () => {
    expect(resolveTheme(document, win(true))).toBe('dark');
    expect(resolveTheme(document, win(false))).toBe('light');
    document.documentElement.setAttribute('data-theme', 'light');
    expect(resolveTheme(document, win(true))).toBe('light');
    document.documentElement.setAttribute('data-theme', 'dark');
    expect(resolveTheme(document, win(false))).toBe('dark');
  });

  it('tells a watcher when data-theme changes the resolved theme', async () => {
    const seen: string[] = [];
    const stop = watchTheme((t) => seen.push(t), document, win(false));
    document.documentElement.setAttribute('data-theme', 'dark');
    await new Promise((r) => setTimeout(r, 0));
    document.documentElement.setAttribute('data-theme', 'light');
    await new Promise((r) => setTimeout(r, 0));
    stop();
    expect(seen).toEqual(['dark', 'light']);
  });

  it('reads the route tokens from the CSS variables', () => {
    document.documentElement.style.setProperty('--ol-route', ' #123456 ');
    document.documentElement.style.setProperty('--ol-route-casing', '#ffffff');
    document.documentElement.style.setProperty('--ol-primary', '#14532d');
    expect(readRouteTokens()).toEqual({
      route: '#123456',
      routeCasing: '#ffffff',
      primary: '#14532d',
    });
  });

  it('says so when the tokens are not loaded', () => {
    expect(() => readRouteTokens()).toThrow(/--ol-route/);
  });
});
