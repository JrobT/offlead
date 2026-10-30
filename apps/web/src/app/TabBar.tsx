import { ChartBar } from '@phosphor-icons/react/dist/csr/ChartBar';
import { ClockCounterClockwise } from '@phosphor-icons/react/dist/csr/ClockCounterClockwise';
import { PawPrint } from '@phosphor-icons/react/dist/csr/PawPrint';
import { useLayoutEffect, useRef, type ComponentType } from 'react';
import { NavLink, useLocation } from 'react-router';
import { strings } from '../strings';
import { cx } from '../ui/cx';

interface IconProps {
  weight: 'fill' | 'regular';
  size: number;
  'aria-hidden': boolean;
  'data-weight': string;
}

interface Tab {
  to: string;
  label: string;
  Icon: ComponentType<IconProps>;
}

const tabs: Tab[] = [
  { to: '/', label: strings.nav.walk, Icon: PawPrint },
  { to: '/walks', label: strings.nav.walks, Icon: ClockCounterClockwise },
  { to: '/stats', label: strings.nav.stats, Icon: ChartBar },
];

/**
 * Puts the pill behind the active item. It glides when the tab changes; the first placement and a
 * resize (text size, rotation, the font arriving) move it at once.
 */
function placePill(list: HTMLElement | null, pill: HTMLElement | null, glide: boolean): void {
  if (!list || !pill) return;
  const active = list.querySelector<HTMLElement>('[data-testid="tab-pill"][data-active="true"]');
  pill.hidden = !active;
  if (!active) return;
  // offset* are layout boxes (the wrapper is the offset parent): a press scale doesn't skew them.
  if (!glide) pill.style.transition = 'none';
  pill.style.width = `${active.offsetWidth}px`;
  pill.style.height = `${active.offsetHeight}px`;
  pill.style.translate = `${active.offsetLeft}px ${active.offsetTop}px`;
  if (!glide) {
    void pill.offsetWidth; // apply the jump before the transition comes back
    pill.style.transition = '';
  }
}

/**
 * DESIGN.md §6 tab bar: `bg`, 64px plus the safe area, three items. The active
 * item has a filled icon and a `primary` label on a `primary-soft` pill; the
 * others have a regular icon and `text-muted`.
 *
 * - Each link fills a third of the bar (at least 48px tall), so the touch
 *   target is bigger than the pill; the focus ring is drawn on the pill.
 * - Switching tabs replaces the history entry, so Back doesn't walk through
 *   every tab you visited (see app/back.ts).
 * - NavLink sets aria-current="page" on the active link, which tells
 *   assistive technology which tab is current; how it is announced depends on
 *   the screen reader.
 * - The pill's padding and the icon/label gap are in rem, so they grow with
 *   the text size and the label never touches the pill's edge.
 * - The bar's own background runs under the gesture area: the safe-area inset
 *   is added as padding, not as a gap.
 * - The `primary-soft` pill is one shape behind the three items that glides to
 *   the active one on `spring-glide` (`ol-glide`, DESIGN.md §5, M1); under
 *   reduced motion it jumps. `data-tabbar` lets a tab switch's screen
 *   transition keep the bar still while the screens crossfade
 *   (styles/screens.css).
 */
export function TabBar() {
  const { pathname } = useLocation();
  const listRef = useRef<HTMLUListElement>(null);
  const pillRef = useRef<HTMLSpanElement>(null);
  const placed = useRef(false);

  useLayoutEffect(() => {
    placePill(listRef.current, pillRef.current, placed.current);
    placed.current = true;
  }, [pathname]);

  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => placePill(list, pillRef.current, false));
    observer.observe(list);
    for (const item of list.querySelectorAll('[data-testid="tab-pill"]')) observer.observe(item);
    return () => observer.disconnect();
  }, []);

  return (
    <nav
      aria-label={strings.nav.label}
      data-tabbar
      className="shrink-0 border-t border-border-subtle bg-bg pb-[var(--ol-inset-bottom)]"
    >
      {/* Clipped sideways: while the screen is resized (a phone turned) the pill is still where the
          old layout put it for a frame, and must not make the page scroll sideways. */}
      <div className="relative mx-auto max-w-[560px] overflow-x-clip">
        <span
          ref={pillRef}
          aria-hidden="true"
          data-testid="tab-indicator"
          className="ol-glide pointer-events-none absolute top-0 left-0 rounded-pill bg-primary-soft"
        />
        <ul
          ref={listRef}
          className="relative flex min-h-[64px] items-stretch px-space-2 py-[0.25rem]"
        >
          {tabs.map(({ to, label, Icon }) => (
            <li key={to} className="flex flex-1">
              <NavLink
                to={to}
                end={to === '/'}
                replace
                className="group flex min-h-touch flex-1 items-center justify-center outline-none"
              >
                {({ isActive }) => (
                  <span
                    data-testid="tab-pill"
                    data-active={isActive ? 'true' : 'false'}
                    className={cx(
                      'flex min-w-[72px] flex-col items-center gap-[0.125rem] rounded-pill px-space-3 py-[0.25rem]',
                      'group-focus-visible:outline-2 group-focus-visible:outline-offset-2',
                      'group-focus-visible:outline-solid group-focus-visible:outline-accent',
                      isActive ? 'text-primary' : 'text-text-muted',
                    )}
                  >
                    <Icon
                      weight={isActive ? 'fill' : 'regular'}
                      size={24}
                      aria-hidden
                      data-weight={isActive ? 'fill' : 'regular'}
                    />
                    <span className="font-body text-caption font-semibold">{label}</span>
                  </span>
                )}
              </NavLink>
            </li>
          ))}
        </ul>
      </div>
    </nav>
  );
}
