import { formatDistance, offLeadVerdict, type Loop, type Units } from '@offlead/core';
import type { Line } from '@offlead/core';
import { Badge } from '../../ui/Badge';
import { cx } from '../../ui/cx';
import { loopStrings } from './loopStrings';
import { decodeLoopLine } from './polyline';

/** Whole minutes, at least 1. */
export function loopMinutes(loop: Loop): number {
  return Math.max(1, Math.round(loop.estDurationSec / 60));
}

export function greenPercent(loop: Loop): number {
  return Math.round(Math.min(1, Math.max(0, loop.greenShare)) * 100);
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
      className="shrink-0 rounded-sm bg-map-land"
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

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <div className="flex min-w-0 flex-col">
      <dd className="m-0 font-display text-display-l font-black tabular-nums">{value}</dd>
      <dt className="text-small text-text-muted">{label}</dt>
    </div>
  );
}

export interface LoopCardProps {
  loop: Loop;
  units: Units;
  /** 1-based, for "Loop 2 of 3". */
  position: number;
  count: number;
  className?: string;
}

/**
 * One loop, as a `surface` card (DESIGN.md §6): its shape, name, distance and
 * time, and the badges. The Start button is not on the card: there is one per
 * screen, under the carousel, and it starts whichever card is showing.
 */
export function LoopCard({ loop, units, position, count, className }: LoopCardProps) {
  const percent = greenPercent(loop);
  const pins = loop.pins.length;
  const verdict = offLeadVerdict(loop.offLead);
  const fromReports = loop.offLead.source === 'reports';
  const verdictText = loopStrings.offLead[verdict];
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
        <LoopThumbnail line={decodeLoopLine(loop.geometry)} />
        <div className="min-w-0">
          <h2 className="m-0 font-display text-subtitle font-extrabold">{loop.autoName}</h2>
        </div>
      </div>
      <dl className="m-0 flex flex-wrap gap-x-space-4 gap-y-space-2">
        <Stat
          value={formatDistance(loop.distanceM, units, { nbsp: true })}
          label={loopStrings.distanceLabel}
        />
        <Stat value={loopStrings.minutes(loopMinutes(loop))} label={loopStrings.timeLabel} />
      </dl>
      <div className="flex flex-wrap gap-space-2">
        <Badge variant="green">{loopStrings.green(percent)}</Badge>
        {/* Our estimate always carries its "Estimate" label; walkers' reports and "unknown" don't. */}
        <Badge variant={fromReports || verdict === 'unknown' ? 'pins' : 'estimate'}>
          {fromReports ? loopStrings.fromReports(verdictText) : verdictText}
        </Badge>
        {pins > 0 && <Badge variant="pins">{loopStrings.pins(pins)}</Badge>}
      </div>
    </div>
  );
}
