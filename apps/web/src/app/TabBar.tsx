import { ChartBar } from '@phosphor-icons/react/dist/csr/ChartBar';
import { ClockCounterClockwise } from '@phosphor-icons/react/dist/csr/ClockCounterClockwise';
import { PawPrint } from '@phosphor-icons/react/dist/csr/PawPrint';
import type { ComponentType } from 'react';
import { NavLink } from 'react-router';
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
 * DESIGN.md §6 tab bar: `bg`, 64px plus the safe area, three items. The active
 * item has a filled icon and a `primary` label on a `primary-soft` pill; the
 * others have a regular icon and `text-muted`. Each link fills a third of the
 * bar (at least 48px tall), so the touch target is bigger than the pill. The
 * focus ring is drawn on the pill. NavLink sets aria-current="page", which is
 * what TalkBack reads as "selected".
 */
export function TabBar() {
  return (
    <nav
      aria-label={strings.nav.label}
      className="shrink-0 border-t border-border-subtle bg-bg pb-[env(safe-area-inset-bottom)]"
    >
      <ul className="mx-auto flex min-h-[64px] max-w-[560px] items-stretch px-space-2 py-space-2">
        {tabs.map(({ to, label, Icon }) => (
          <li key={to} className="flex flex-1">
            <NavLink
              to={to}
              end={to === '/'}
              className="group flex min-h-touch flex-1 items-center justify-center outline-none"
            >
              {({ isActive }) => (
                <span
                  data-testid="tab-pill"
                  data-active={isActive ? 'true' : 'false'}
                  className={cx(
                    'flex min-w-[72px] flex-col items-center rounded-pill px-space-3 py-space-1',
                    'group-focus-visible:outline-2 group-focus-visible:outline-offset-2',
                    'group-focus-visible:outline-solid group-focus-visible:outline-accent',
                    isActive ? 'bg-primary-soft text-primary' : 'text-text-muted',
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
    </nav>
  );
}
