// M0's /dev/motion page (dev only): the shared motion pieces of DESIGN.md §5 ("Shared pieces")
// side by side, for e2e/motion.spec.ts and the M0 evidence. Press, the segmented glide, chip
// pops and ticks, and Presence on a notice and on a list (London parks, public names only).
import { CaretRight } from '@phosphor-icons/react/dist/csr/CaretRight';
import { useState, type ReactNode } from 'react';
import { RecenterButton } from '../lib/map/RecenterButton';
import { MapZoom } from '../lib/map/MapZoom';
import { Button } from '../ui/Button';
import { Chip, ChipGroup } from '../ui/Chip';
import { cx, focusRing } from '../ui/cx';
import { Presence } from '../ui/motion/Presence';
import { springs } from '../ui/motion/tokens';
import { usePresentItems } from '../ui/motion/usePresentItems';
import { Segmented } from '../ui/Segmented';

const PARKS = [
  'Clapham Common',
  'Hyde Park',
  'Regent’s Park',
  'Victoria Park',
  'Greenwich Park',
  'Battersea Park',
  'Hampstead Heath',
  'Richmond Park',
];

const OPTIONS = ['Well lit', 'Paved', 'Hot day', 'Quieter'];

function Section({ title, note, children }: { title: string; note: string; children: ReactNode }) {
  return (
    <section className="mt-space-5">
      <h2 className="text-title font-extrabold">{title}</h2>
      <p className="mt-space-1 max-w-[65ch] text-small text-text-muted">{note}</p>
      <div className="mt-space-3">{children}</div>
    </section>
  );
}

function ListDemo() {
  const [parks, setParks] = useState(PARKS.slice(0, 4));
  const [round, setRound] = useState(0);
  const rows = usePresentItems(parks, (p) => p);
  const next = PARKS.find((p) => !parks.includes(p));
  return (
    <div>
      <div className="flex flex-wrap gap-space-2">
        <Button
          variant="secondary"
          data-testid="list-add"
          isDisabled={!next}
          onPress={() => next && setParks([...parks.slice(0, 1), next, ...parks.slice(1)])}
        >
          Add a place
        </Button>
        <Button
          variant="secondary"
          data-testid="list-remove"
          isDisabled={parks.length === 0}
          onPress={() => setParks(parks.filter((_, i) => i !== 1 % Math.max(parks.length, 1)))}
        >
          Remove the second
        </Button>
        <Button variant="quiet" data-testid="list-replay" onPress={() => setRound(round + 1)}>
          Replay the list
        </Button>
      </div>
      <ul
        key={round}
        data-testid="motion-list"
        className="m-0 mt-space-3 flex max-w-[420px] list-none flex-col p-0"
      >
        {rows.map(({ item, key, show, isNew, onExited }, i) => (
          <Presence
            as="li"
            key={key}
            show={show}
            index={isNew ? 0 : i}
            grow={isNew}
            onExited={onExited}
            data-testid="motion-row"
          >
            {/* The spacing is inside the item, so it closes with it (no parent gap). */}
            <div className="pb-space-2">
              <button
                type="button"
                className={cx(
                  'ol-press ol-press-card flex w-full cursor-pointer items-center justify-between rounded-lg bg-surface px-space-3 py-space-2 text-left font-body text-body text-text',
                  focusRing,
                )}
              >
                <span className="font-semibold">{item}</span>
                <CaretRight size={20} aria-hidden />
              </button>
            </div>
          </Presence>
        ))}
      </ul>
    </div>
  );
}

export default function DevMotion() {
  const [goal, setGoal] = useState('time');
  const [time, setTime] = useState('30');
  const [options, setOptions] = useState<string[]>(['Paved']);
  const [notice, setNotice] = useState(false);

  return (
    <div className="mx-auto max-w-[960px] px-space-3 pb-space-7 min-[600px]:px-space-4">
      <header className="py-space-3">
        <h1 className="text-display-l font-black">Offlead motion kit</h1>
        <p className="text-small text-text-muted">
          DESIGN.md §5, level “more”: press, selection and presence
        </p>
      </header>

      <Section
        title="Press"
        note="Held: 0.97 (cards and rows 0.985; the primary button drops 4px). Let go on spring-press."
      >
        <div className="flex flex-wrap items-center gap-space-3">
          <Button data-testid="press-primary">Start walk</Button>
          <Button variant="secondary" data-testid="press-secondary">
            Shuffle
          </Button>
          <Button variant="quiet">Not now</Button>
          <div className="flex items-center gap-space-2 rounded-lg bg-map-park p-space-2">
            <RecenterButton visible onPress={() => {}} />
            <MapZoom horizontal onZoomIn={() => {}} onZoomOut={() => {}} />
          </div>
        </div>
      </Section>

      <Section
        title="Selection"
        note="The thumb glides on spring-glide. A chip pops on spring-pop when chosen; a toggle chip's tick pops in."
      >
        <div className="flex flex-col items-start gap-space-3">
          <Segmented
            aria-label="Goal type"
            data-testid="motion-segmented"
            value={goal}
            onChange={setGoal}
            options={[
              { value: 'time', label: 'Time' },
              { value: 'steps', label: 'Steps' },
            ]}
          />
          <ChipGroup
            aria-label="Walk length"
            selectedKeys={[time]}
            onSelectionChange={(keys) => {
              const [key] = [...keys];
              if (key !== undefined) setTime(String(key));
            }}
          >
            {['20', '30', '45', '60'].map((m) => (
              <Chip key={m} id={m} data-testid={`motion-time-${m}`}>
                {m} min
              </Chip>
            ))}
          </ChipGroup>
          <div className="flex flex-wrap gap-space-2" role="group" aria-label="Loop options">
            {OPTIONS.map((o) => (
              <Chip
                key={o}
                tick
                // As the loop options do: a label that wraps at large text grows the chip.
                className="h-auto! min-h-chip py-space-1 text-center"
                data-testid={`motion-option-${o}`}
                isSelected={options.includes(o)}
                onChange={(on) => setOptions(on ? [...options, o] : options.filter((x) => x !== o))}
              >
                {o}
              </Chip>
            ))}
          </div>
        </div>
      </Section>

      <Section
        title="Presence"
        note="In: fades and rises 8px on spring-enter. Out: fades while its space closes, so nothing below jumps."
      >
        <Button variant="secondary" data-testid="notice-toggle" onPress={() => setNotice(!notice)}>
          {notice ? 'Hide the notice' : 'Show the notice'}
        </Button>
        <div role="status" className="mt-space-3 max-w-[420px]">
          <Presence show={notice} grow data-testid="motion-notice">
            <p className="m-0 mb-space-3 rounded-md bg-primary-soft p-space-3 text-small text-text">
              The screen stays on while you walk.
            </p>
          </Presence>
        </div>
        <p data-testid="below-notice" className="m-0 max-w-[420px] text-small text-text-muted">
          This line is below the notice: it slides, it never jumps.
        </p>
        <div className="mt-space-4">
          <ListDemo />
        </div>
      </Section>

      <Section title="Springs" note="Stiffness / damping (mass 1), and the CSS curve's length.">
        <ul className="m-0 list-none p-0 text-small">
          {Object.entries(springs).map(([name, s]) => (
            <li key={name}>
              <code>spring-{name}</code>: {s.stiffness} / {s.damping}, {s.ms} ms
            </li>
          ))}
        </ul>
      </Section>
    </div>
  );
}
