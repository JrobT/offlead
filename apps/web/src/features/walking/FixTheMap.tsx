import { osmEditUrl, type Position } from '@offlead/core';
import { cx } from '../../ui/cx';
import { fixMapStrings } from './binStrings';

/**
 * A link that opens OpenStreetMap's editor at a place (the map's data is OpenStreetMap's, so a
 * missing bin or tap is fixed there). A plain link, opened by the person: nothing is sent to our
 * server, and OpenStreetMap sees only the place in the address.
 */
export function FixTheMapLink({
  at,
  children = fixMapStrings.link,
  className,
}: {
  at: Position;
  children?: string;
  className?: string;
}) {
  return (
    <a
      href={osmEditUrl(at[1], at[0])}
      target="_blank"
      rel="noopener noreferrer"
      data-testid="fix-map-link"
      className={cx('font-semibold text-primary underline underline-offset-2', className)}
    >
      {children}
    </a>
  );
}

/** The help block in the map credits: what to do, the link, and when it reaches everyone. */
export function FixTheMapHelp({ at }: { at: Position }) {
  return (
    <div data-testid="fix-map" className="mt-space-2 border-t border-border-subtle pt-space-2">
      <p className="m-0 font-semibold text-text">{fixMapStrings.title}</p>
      <p className="m-0 mt-space-1">{fixMapStrings.how}</p>
      <p className="m-0 mt-space-1">
        <FixTheMapLink at={at} />
      </p>
      <p className="m-0 mt-space-1">{fixMapStrings.reach}</p>
    </div>
  );
}
