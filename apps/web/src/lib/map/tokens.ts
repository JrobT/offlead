// Reads the DESIGN.md colour tokens at runtime. The CSS variables in
// styles/tokens.css are the single source of truth for the route layer, so the
// theme switch (system, data-theme) needs no second copy of any colour.

export interface RouteTokens {
  route: string;
  routeCasing: string;
  primary: string;
}

const NAMES: Record<keyof RouteTokens, string> = {
  route: '--ol-route',
  routeCasing: '--ol-route-casing',
  primary: '--ol-primary',
};

export function readRouteTokens(root: Element = document.documentElement): RouteTokens {
  const style = getComputedStyle(root);
  const read = (name: string) => {
    const value = style.getPropertyValue(name).trim();
    if (!value) throw new Error(`Design token ${name} is not defined (is tokens.css loaded?)`);
    return value;
  };
  return {
    route: read(NAMES.route),
    routeCasing: read(NAMES.routeCasing),
    primary: read(NAMES.primary),
  };
}

/** The colours of a dog pin (DESIGN.md §7): a `bg` disc, a `border-strong` ring, a `text` glyph. */
export interface PinTokens {
  bg: string;
  ring: string;
  glyph: string;
}

const PIN_NAMES: Record<keyof PinTokens, string> = {
  bg: '--ol-bg',
  ring: '--ol-border-strong',
  glyph: '--ol-text',
};

export function readPinTokens(root: Element = document.documentElement): PinTokens {
  const style = getComputedStyle(root);
  const read = (name: string) => {
    const value = style.getPropertyValue(name).trim();
    if (!value) throw new Error(`Design token ${name} is not defined (is tokens.css loaded?)`);
    return value;
  };
  return { bg: read(PIN_NAMES.bg), ring: read(PIN_NAMES.ring), glyph: read(PIN_NAMES.glyph) };
}

export type ResolvedTheme = 'light' | 'dark';

/**
 * The theme the app is showing: an explicit `data-theme` wins, otherwise the
 * system setting (the same rule tokens.css uses).
 */
export function resolveTheme(
  doc: Document = document,
  win: Pick<Window, 'matchMedia'> = window,
): ResolvedTheme {
  const forced = doc.documentElement.getAttribute('data-theme');
  if (forced === 'light' || forced === 'dark') return forced;
  return win.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

/** Calls `onChange` when the resolved theme changes. Returns an unsubscribe. */
export function watchTheme(
  onChange: (theme: ResolvedTheme) => void,
  doc: Document = document,
  win: Pick<Window, 'matchMedia'> = window,
): () => void {
  let current = resolveTheme(doc, win);
  const check = () => {
    const next = resolveTheme(doc, win);
    if (next !== current) {
      current = next;
      onChange(next);
    }
  };
  const observer = new MutationObserver(check);
  observer.observe(doc.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  const media = win.matchMedia('(prefers-color-scheme: dark)');
  media.addEventListener('change', check);
  return () => {
    observer.disconnect();
    media.removeEventListener('change', check);
  };
}
