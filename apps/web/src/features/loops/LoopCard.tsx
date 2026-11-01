import { useLayoutEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import {
  accessLandSeason,
  distanceMeters,
  formatDistance,
  offLeadVerdict,
  type Loop,
  type Units,
} from '@offlead/core';
import { ArrowSquareOut } from '@phosphor-icons/react/dist/csr/ArrowSquareOut';
import type { Line } from '@offlead/core';
import { Badge } from '../../ui/Badge';
import { cx } from '../../ui/cx';
import { Presence } from '../../ui/motion/Presence';
import { STAGGER_CARDS } from '../../ui/motion/tokens';
import { isLocked } from '../../lib/entitlement/limits';
import { LockChip } from '../../features/unlock/LockChip';
import { loopNotes, WATER_GAP_OK_M, type LoopNotes } from './loopNotes';
import { loopStrings } from './loopStrings';
import { decodeLoopLine } from './polyline';
import { STARTS_AWAY_M } from './startNearest';
import { useAccessLand } from './useAccessLand';

/** Whole minutes, at least 1. */
export function loopMinutes(loop: Loop): number {
  return Math.max(1, Math.round(loop.estDurationSec / 60));
}

export function greenPercent(loop: Loop): number {
  return Math.round(Math.min(1, Math.max(0, loop.greenShare)) * 100);
}

/**
 * How far from the walker the loop starts (m), when that is more than STARTS_AWAY_M: loops are
 * planned round the walker's grid square and started at their nearest point (decision 67), which
 * can still be a short walk away. Null when it starts where they are.
 */
export function startsAwayM(loop: Loop, line: Line = decodeLoopLine(loop.geometry)): number | null {
  const first = line[0];
  if (!first) return null;
  const away = distanceMeters([loop.start.lng, loop.start.lat], first);
  return away > STARTS_AWAY_M ? away : null;
}

const THUMB = 72;
const THUMB_PAD = 8;
const THUMB_POINTS = 48;

/** The loop's outline scaled to fit a square, as an SVG `points` string. */
export function thumbnailPoints(line: Line, size = THUMB, pad = THUMB_PAD): string {
  if (line.length < 2) return '';
  const lat0 = (line[0] as [number, number])[1];
  const kx = Math.cos((lat0 * Math.PI) / 180);
  const xs = line.map(([lng]) => lng * kx);
  const ys = line.map(([, lat]) => -lat);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const span = Math.max(Math.max(...xs) - minX, Math.max(...ys) - minY) || 1;
  const scale = (size - pad * 2) / span;
  const offX = (size - (Math.max(...xs) - minX) * scale) / 2;
  const offY = (size - (Math.max(...ys) - minY) * scale) / 2;
  const step = Math.max(1, Math.floor(line.length / THUMB_POINTS));
  const picked: number[] = [];
  for (let i = 0; i < line.length; i += step) picked.push(i);
  if (picked[picked.length - 1] !== line.length - 1) picked.push(line.length - 1);
  return picked
    .map(
      (i) =>
        `${((xs[i] as number) - minX) * scale + offX},${((ys[i] as number) - minY) * scale + offY}`,
    )
    .join(' ');
}

/**
 * The loop's shape on a `map-land` square (DESIGN.md §6: "map thumbnail,
 * radius-sm"). It is drawn from the route itself, so it needs no tiles and
 * works offline.
 */
export function LoopThumbnail({ line }: { line: Line }) {
  const points = thumbnailPoints(line);
  const start = points.split(' ')[0]?.split(',') ?? [];
  return (
    <svg
      aria-hidden="true"
      viewBox={`0 0 ${THUMB} ${THUMB}`}
      width={THUMB}
      height={THUMB}
      data-testid="loop-thumbnail"
      className="shrink-0 rounded-sm bg-map-land group-data-[squeezed=true]/sheet:hidden"
    >
      <polyline
        points={points}
        fill="none"
        strokeWidth={3}
        strokeLinecap="round"
        strokeLinejoin="round"
        className="stroke-route"
      />
      {start[0] && <circle cx={start[0]} cy={start[1]} r={4} className="fill-primary" />}
    </svg>
  );
}

/**
 * A stat tile (DESIGN.md §6): the number in `display-l`, or in `title` when two of them would not
 * sit side by side at the card's width and the system's text size (`display-l` at 130% is 41.6 px
 * and two need 295 px of a 360 px phone's 264). See `Stats`.
 */
function Stat({ value, label }: { value: string; label: string }) {
  return (
    // A description list reads term then detail; the value is shown above its label.
    <div className="flex min-w-0 flex-col-reverse">
      <dt className="text-small text-text-muted">{label}</dt>
      <dd className="m-0 font-display text-display-l font-black tabular-nums group-data-[compact=true]/stats:text-title">
        {value}
      </dd>
    </div>
  );
}

/**
 * Distance and time, side by side. They start at `display-l`; if the row then wraps, they drop
 * to `title` (and only if they wrap even then do they stack: at 200% text they cannot fit).
 * It is measured, not a width rule, because what the text size does differs by platform: Android's
 * text size scales every font size, px as well as rem, and container queries in `em` or `cqi`
 * do not see it (checked on the emulator at font scale 1.3). Layout is synchronous, so the
 * first paint already has the right size. Not React state: the size changes with the width, the
 * values and the web fonts arriving, and none of those should render the card again.
 */
function Stats({ children }: { children: ReactNode }) {
  const row = useRef<HTMLDListElement>(null);
  useLayoutEffect(() => {
    const el = row.current;
    if (!el) return;
    const fit = () => {
      el.dataset.compact = 'false';
      const [first, second] = Array.from(el.children) as HTMLElement[];
      if (first && second && second.offsetTop > first.offsetTop) el.dataset.compact = 'true';
    };
    fit();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(fit);
    observer?.observe(el);
    // Nunito arrives after the first layout, and is wider than the fallback.
    void document.fonts?.ready.then(fit);
    return () => observer?.disconnect();
  });
  return (
    <dl
      ref={row}
      data-testid="loop-stats"
      className="group/stats m-0 flex flex-wrap gap-x-space-3 gap-y-space-2"
    >
      {children}
    </dl>
  );
}

/** The hot-day line: how far apart the loop's mapped drinking water is (T39). */
export function waterLine(notes: LoopNotes, units: Units): string | null {
  if (notes.waterGapM === undefined) return null;
  if (!notes.waterStops) return loopStrings.waterNone;
  const gap = formatDistance(notes.waterGapM, units, { nbsp: true });
  return notes.waterGapM <= WATER_GAP_OK_M
    ? loopStrings.waterEvery(gap)
    : loopStrings.waterSparse(gap);
}

/**
 * The open access land line (T41): which lead rule is on today, by the phone's own date. On the
 * card it is the title and the gist, one paragraph about as long as the livestock line it takes
 * the place of; with `detail` (in "About this loop") it is the full banner from
 * docs/audits/open-access-land.md and the link to the rules.
 */
export function AccessLandNote({
  now = new Date(),
  detail = false,
}: {
  now?: Date;
  detail?: boolean;
}) {
  const copy = loopStrings.accessLand[accessLandSeason(now)];
  return (
    <p
      data-testid={detail ? 'loop-access-land-detail' : 'loop-access-land'}
      className={detail ? 'm-0 text-small text-text-muted' : 'm-0 text-small text-text'}
    >
      <strong className="font-semibold">{copy.title}.</strong>{' '}
      {detail ? copy.body : loopStrings.accessLand.short}
      {detail && (
        <>
          {' '}
          <a
            href={loopStrings.accessLand.href}
            target="_blank"
            rel="noopener noreferrer"
            className="font-semibold text-primary underline underline-offset-2"
          >
            {loopStrings.accessLand.link}
            <ArrowSquareOut aria-hidden className="ml-[0.25em] inline align-[-0.1em]" size={14} />
          </a>
        </>
      )}
    </p>
  );
}

/**
 * The card's notes beyond the badges (T39, T41): the backup router ignored the loop options, the
 * hot-day water stops, and the lead advice. Plain lines, so they wrap at any text size. Open
 * access land comes first and takes the place of the livestock line, which it already says.
 */
function LoopNoteLines({ loop, units }: { loop: Loop; units: Units }) {
  const notes = loopNotes(loop);
  const water = waterLine(notes, units);
  const accessLand = useAccessLand(loop);
  const livestock = !accessLand && notes.livestockM !== undefined;
  // Each line is a `Presence` (M3): it fades in and rises, and leaves by closing its space, so
  // nothing below jumps. The card's `gap` would stay until a line unmounted and then drop out
  // as a jump, so the lines carry their own space (`pt-space-3`, inside) and this box cancels
  // the one gap it sits behind (`-mt-space-3`), whether it holds lines or none.
  return (
    <div className="-mt-space-3">
      <Presence show={accessLand} index={0} stagger={STAGGER_CARDS}>
        <div className="pt-space-3">
          <AccessLandNote />
        </div>
      </Presence>
      <Presence show={notes.modesIgnored === true} index={1} stagger={STAGGER_CARDS}>
        <p data-testid="loop-modes-ignored" className="m-0 pt-space-3 text-small text-text-muted">
          {loopStrings.modesIgnored}
        </p>
      </Presence>
      <Presence show={water !== null} index={2} stagger={STAGGER_CARDS}>
        <p data-testid="loop-water" className="m-0 pt-space-3 text-small text-text">
          {water}
        </p>
      </Presence>
      <Presence show={livestock} index={3} stagger={STAGGER_CARDS}>
        <p data-testid="loop-livestock" className="m-0 pt-space-3 text-small text-text">
          {loopStrings.livestock}
        </p>
      </Presence>
    </div>
  );
}

/** A badge's place in its row, for its pop-in delay (`.ol-badge-in`, loopsMotion.css). */
const badgeAt = (i: number) => ({ '--ol-badge-i': i }) as CSSProperties;

export interface LoopCardProps {
  loop: Loop;
  units: Units;
  /** 1-based, for "Loop 2 of 3". */
  position: number;
  count: number;
  className?: string;
  /** Whether the user has Offlead unlocked (SPEC decision 75). */
  unlocked?: boolean;
  /**
   * Whether this is the card showing in the carousel. A free card sells only when it is the one
   * being read: the lock chip and its line sit on the selected card, not on all three (X3).
   */
  selected?: boolean;
}

/**
 * One loop, as a `surface` card (DESIGN.md §6): its shape, name, distance and
 * time, and the badges. The Start button is not on the card: there is one per
 * screen, under the carousel, and it starts whichever card is showing.
 */
export function LoopCard({
  loop,
  units,
  position,
  count,
  className,
  unlocked = true,
  selected = true,
}: LoopCardProps) {
  const percent = greenPercent(loop);
  const pins = loop.pins.length;
  const verdict = offLeadVerdict(loop.offLead);
  const fromReports = loop.offLead.source === 'reports';
  const verdictText = loopStrings.offLead[verdict];
  const line = decodeLoopLine(loop.geometry);
  const away = startsAwayM(loop, line);
  const badgesLocked = isLocked('offlead-badges', unlocked);
  return (
    <div
      role="group"
      aria-roledescription="slide"
      aria-label={loopStrings.slide(position, count, loop.autoName)}
      data-testid="loop-card"
      data-loop-id={loop.id}
      data-position={position}
      className={cx('flex flex-col gap-space-3 rounded-lg bg-surface p-space-3', className)}
    >
      <div className="flex items-center gap-space-3">
        <LoopThumbnail line={line} />
        <div className="min-w-0">
          {/* At large text (the sheet is squeezed) the name stops at two lines; the slide's label has it whole. */}
          <h2 className="m-0 font-display text-subtitle font-extrabold group-data-[squeezed=true]/sheet:line-clamp-2">
            {loop.autoName}
          </h2>
          {/* Nothing sits beside the h2 in a gap, so the line needs no space of its own. */}
          <Presence show={away !== null}>
            <p data-testid="loop-starts-away" className="m-0 text-small text-text-muted">
              {away !== null && loopStrings.startsAway(formatDistance(away, units, { nbsp: true }))}
            </p>
          </Presence>
        </div>
      </div>
      <Stats>
        <Stat
          value={formatDistance(loop.distanceM, units, { nbsp: true })}
          label={loopStrings.distanceLabel}
        />
        <Stat value={loopStrings.minutes(loopMinutes(loop))} label={loopStrings.timeLabel} />
      </Stats>
      {/* In the loops carousel the badges pop in after their card, 40 ms apart (M5, loopsMotion.css). */}
      <div className="flex flex-wrap gap-space-2">
        <Badge variant="green" className="ol-badge-in" style={badgeAt(0)}>
          {loopStrings.green(percent)}
        </Badge>
        {badgesLocked ? (
          selected ? (
            <LockChip feature="offlead-badges" className="ol-badge-in" style={badgeAt(1)} />
          ) : null
        ) : (
          /* Our estimate always carries its "Estimate" label; walkers' reports and "unknown" don't. */
          <Badge
            variant={fromReports || verdict === 'unknown' ? 'pins' : 'estimate'}
            className="ol-badge-in"
            style={badgeAt(1)}
          >
            {fromReports ? loopStrings.fromReports(verdictText) : verdictText}
          </Badge>
        )}
        {badgesLocked ? null : pins > 0 ? (
          <Badge variant="pins" className="ol-badge-in" style={badgeAt(2)}>
            {loopStrings.pins(pins)}
          </Badge>
        ) : null}
      </div>
      {badgesLocked
        ? selected && (
            <p data-testid="loop-badges-locked" className="m-0 text-small text-text-muted">
              {loopStrings.badgesLocked}
            </p>
          )
        : pins === 0 && (
            <p data-testid="loop-no-pins" className="m-0 text-small text-text-muted">
              {loopStrings.noPins}
            </p>
          )}
      <LoopNoteLines loop={loop} units={units} />
    </div>
  );
}
