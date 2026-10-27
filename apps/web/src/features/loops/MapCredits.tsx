/**
 * The map's credit line (DESIGN.md §7: always visible, `caption`), for when a bottom sheet
 * covers the one the map draws along its own bottom edge. Same text and links as the map's.
 */
const CREDITS = [
  { name: 'OpenStreetMap', href: 'https://www.openstreetmap.org/copyright', before: '© ' },
  { name: 'OpenFreeMap', href: 'https://openfreemap.org', before: '' },
  { name: 'OpenMapTiles', href: 'https://openmaptiles.org', before: '' },
] as const;

export function MapCredits() {
  return (
    <p
      data-testid="sheet-credits"
      className="pointer-events-none m-0 flex flex-wrap justify-end px-space-2 pb-[2px] text-right font-body text-caption font-semibold text-text-muted"
    >
      <span className="pointer-events-auto rounded-sm bg-bg/80 px-space-1">
        {CREDITS.map(({ name, href, before }, i) => (
          <span key={name}>
            {i === 0 ? '' : ' · '}
            {before}
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="underline underline-offset-2"
            >
              {name}
            </a>
            {i === 0 ? ' contributors' : ''}
          </span>
        ))}
      </span>
    </p>
  );
}
