import { cx } from './cx';
import { MADE_BY, PROPAAPPS_MARK, PROPAAPPS_SIZES, type PropaAppsSize } from './propaAppsMarkArt';

/** Heights in rem, so the mark grows with the system text size like the words beside it. */
const HEIGHT: Record<PropaAppsSize, string> = {
  sm: 'h-[1rem]',
  md: 'h-[1.25rem]',
  lg: 'h-[1.5rem]',
  xl: 'h-[3rem]',
};

/**
 * The PropaApps mark (DESIGN.md section 6): the maker's tile and name, drawn in `currentColor`,
 * so the place that uses it sets the colour, always `text-muted`. The shape is in
 * `propaAppsMarkArt.ts`. It is an image named "PropaApps" by default; pass `decorative` when
 * the visible text beside it already says "PropaApps", so it is never announced twice.
 */
export function PropaAppsMark({
  size = 'md',
  decorative = false,
  className,
}: {
  size?: PropaAppsSize;
  decorative?: boolean;
  className?: string;
}) {
  const height = PROPAAPPS_SIZES[size];
  const { width: artWidth, height: artHeight } = PROPAAPPS_MARK;
  return (
    <svg
      viewBox={`0 0 ${artWidth} ${artHeight}`}
      width={Math.round((height * artWidth) / artHeight)}
      height={height}
      fill="currentColor"
      focusable="false"
      {...(decorative
        ? { 'aria-hidden': true }
        : { role: 'img', 'aria-label': PROPAAPPS_MARK.name })}
      className={cx('w-auto shrink-0', HEIGHT[size], className)}
    >
      <path fillRule="evenodd" d={PROPAAPPS_MARK.tile} />
      <path d={PROPAAPPS_MARK.word} />
    </svg>
  );
}

/**
 * "Offlead is made by" and the mark, quiet: `text-muted`, `small`, no link. The mark carries
 * the name, so a screen reader reads "Offlead is made by PropaApps" once.
 */
export function MadeBy({ className }: { className?: string }) {
  return (
    <p
      className={cx(
        'm-0 flex flex-wrap items-center gap-x-space-2 gap-y-space-1 font-body text-small text-text-muted',
        className,
      )}
    >
      <span>{MADE_BY}</span>
      <PropaAppsMark />
    </p>
  );
}
