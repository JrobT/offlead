import { useEffect, type ReactNode } from 'react';
import { strings } from '../strings';
import { cx } from '../ui/cx';

/**
 * A plain column for text screens: max 560px, a 16px gutter (24px from 600px)
 * that never sits under a notch or the system bars (DESIGN.md §3). The side
 * insets come from --ol-inset-* (styles/global.css). The top inset is the
 * layout's job (TabsLayout and Settings have a spacer above the scroll area);
 * pages that don't scroll in a layout pass `insetTop`. Map screens later skip
 * this and go full-bleed.
 */
export function Screen({
  children,
  className,
  insetTop = false,
  as: Tag = 'div',
}: {
  children: ReactNode;
  className?: string;
  insetTop?: boolean;
  /** `main` when the screen is the page's one main landmark and no layout provides it. */
  as?: 'div' | 'main';
}) {
  return (
    <Tag
      className={cx(
        'mx-auto w-full max-w-[560px] pb-space-4',
        insetTop ? 'pt-[calc(var(--ol-inset-top)+var(--ol-space-3))]' : 'pt-space-3',
        'pl-[max(var(--ol-space-3),var(--ol-inset-left))]',
        'pr-[max(var(--ol-space-3),var(--ol-inset-right))]',
        'min-[600px]:pl-[max(var(--ol-space-4),var(--ol-inset-left))]',
        'min-[600px]:pr-[max(var(--ol-space-4),var(--ol-inset-right))]',
        className,
      )}
    >
      {children}
    </Tag>
  );
}

/** Sets the tab title, e.g. "Walks · Offlead", so history and screen readers say where you are. */
export function useDocumentTitle(title: string): void {
  useEffect(() => {
    document.title = title === strings.appName ? title : `${title} · ${strings.appName}`;
  }, [title]);
}
