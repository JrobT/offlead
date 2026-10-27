import { useEffect, type ReactNode } from 'react';
import { strings } from '../strings';
import { cx } from '../ui/cx';

/**
 * A plain column for text screens: max 560px, a 16px gutter (24px from 600px)
 * that never sits under a notch or the system bars (DESIGN.md §3). Map screens
 * later skip this and go full-bleed.
 */
export function Screen({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={cx(
        'mx-auto w-full max-w-[560px]',
        'pt-[max(var(--ol-space-3),env(safe-area-inset-top))] pb-space-4',
        'pl-[max(var(--ol-space-3),env(safe-area-inset-left))]',
        'pr-[max(var(--ol-space-3),env(safe-area-inset-right))]',
        'min-[600px]:pl-[max(var(--ol-space-4),env(safe-area-inset-left))]',
        'min-[600px]:pr-[max(var(--ol-space-4),env(safe-area-inset-right))]',
        className,
      )}
    >
      {children}
    </div>
  );
}

/** Sets the tab title, e.g. "Walks · Offlead", so history and screen readers say where you are. */
export function useDocumentTitle(title: string): void {
  useEffect(() => {
    document.title = title === strings.appName ? title : `${title} · ${strings.appName}`;
  }, [title]);
}
