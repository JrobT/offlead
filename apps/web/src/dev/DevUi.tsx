// T6 owns this file: the /?dev=ui component gallery. Dev only; real screens
// arrive from T7 on.
import { useEffect, useState, type ReactNode } from 'react';
import { MotionConfig } from 'motion/react';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Chip, ChipGroup } from '../ui/Chip';
import { Segmented } from '../ui/Segmented';

type ThemeChoice = 'system' | 'light' | 'dark';

const themeOptions = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

const colourTokens: Array<{ token: string; role: string }> = [
  { token: 'bg', role: 'App background' },
  { token: 'surface', role: 'Cards, chips, sheets' },
  { token: 'text', role: 'Primary text, icons' },
  { token: 'text-muted', role: 'Secondary text' },
  { token: 'text-disabled', role: 'Disabled labels' },
  { token: 'border-subtle', role: 'Decorative dividers' },
  { token: 'border-strong', role: 'Inputs, outlines' },
  { token: 'primary', role: 'Buttons, links, selection' },
  { token: 'primary-hover', role: 'Primary hover' },
  { token: 'primary-lip', role: '4px lip under primary' },
  { token: 'on-primary', role: 'Text on primary' },
  { token: 'primary-soft', role: 'Secondary fill' },
  { token: 'accent', role: 'Berry: estimates, focus' },
  { token: 'route', role: 'Route line' },
  { token: 'route-casing', role: 'Route casing' },
  { token: 'success', role: 'Saved, sent' },
  { token: 'warning', role: 'Weak GPS' },
  { token: 'error', role: 'Failures' },
  { token: 'map-land', role: 'Map land' },
  { token: 'map-park', role: 'Map park' },
  { token: 'map-wood', role: 'Map wood' },
  { token: 'map-water', role: 'Map water' },
  { token: 'map-road', role: 'Map road' },
  { token: 'map-road-casing', role: 'Map road casing' },
  { token: 'map-label', role: 'Map label' },
];

const typeScale: Array<{ token: string; spec: string; className: string; sample: string }> = [
  {
    token: 'display-xl',
    spec: '44 / 48 · Nunito 900',
    className: 'font-display font-black text-display-xl',
    sample: '41:07',
  },
  {
    token: 'display-l',
    spec: '32 / 38 · Nunito 900',
    className: 'font-display font-black text-display-l',
    sample: 'How long have you got?',
  },
  {
    token: 'title',
    spec: '24 / 30 · Nunito 800',
    className: 'font-display font-extrabold text-title',
    sample: 'Pond and the long field',
  },
  {
    token: 'subtitle',
    spec: '20 / 26 · Nunito 800',
    className: 'font-display font-extrabold text-subtitle',
    sample: 'Three loops ready',
  },
  {
    token: 'body',
    spec: '16 / 24 · Figtree 400',
    className: 'font-body font-normal text-body',
    sample: 'The middle one passes a pond, so expect a wet dog.',
  },
  {
    token: 'small',
    spec: '14 / 20 · Figtree 500',
    className: 'font-body font-medium text-small',
    sample: '2.9 km · 41 minutes · mostly paths',
  },
  {
    token: 'caption',
    spec: '12 / 16 · Figtree 600',
    className: 'font-body font-semibold text-caption',
    sample: 'Map credits and tab labels',
  },
];

function Section({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section className="mt-space-6">
      <h2 className="text-title font-extrabold">{title}</h2>
      {note && <p className="mt-space-1 max-w-[65ch] text-small text-text-muted">{note}</p>}
      <div className="mt-space-4">{children}</div>
    </section>
  );
}

function Cell({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-space-2">
      <span className="text-caption font-semibold text-text-muted">{label}</span>
      {children}
    </div>
  );
}

function StateGrid({ children }: { children: ReactNode }) {
  return (
    <div className="grid grid-cols-1 gap-x-space-4 gap-y-space-5 min-[420px]:grid-cols-2 md:grid-cols-3">
      {children}
    </div>
  );
}

function Swatches({ theme }: { theme: ThemeChoice }) {
  const [values, setValues] = useState<Record<string, string>>({});
  useEffect(() => {
    const read = () => {
      const cs = getComputedStyle(document.documentElement);
      setValues(
        Object.fromEntries(
          colourTokens.map(({ token }) => [token, cs.getPropertyValue(`--ol-${token}`).trim()]),
        ),
      );
    };
    read();
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    mq.addEventListener('change', read);
    return () => mq.removeEventListener('change', read);
  }, [theme]);

  return (
    <ul className="m-0 grid list-none grid-cols-2 gap-space-3 p-0 md:grid-cols-4">
      {colourTokens.map(({ token, role }) => (
        <li key={token} className="flex flex-col gap-1">
          <span
            aria-hidden="true"
            className="h-14 rounded-md border border-border-subtle"
            style={{ backgroundColor: `var(--ol-${token})` }}
          />
          <span className="text-small font-semibold">{token}</span>
          <span className="text-caption text-text-muted uppercase">{values[token] ?? ''}</span>
          <span className="text-caption text-text-muted">{role}</span>
        </li>
      ))}
    </ul>
  );
}

export default function DevUi() {
  const [theme, setTheme] = useState<ThemeChoice>('system');
  const [time, setTime] = useState('30');
  const [mode, setMode] = useState('time');
  const [chipDemo, setChipDemo] = useState(false);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'system') root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', theme);
  }, [theme]);

  return (
    <MotionConfig reducedMotion="user">
      <div className="mx-auto max-w-[960px] px-space-3 pb-space-7 min-[600px]:px-space-4">
        <header className="sticky top-0 z-10 -mx-space-3 bg-bg px-space-3 py-space-3 min-[600px]:-mx-space-4 min-[600px]:px-space-4">
          <div className="flex flex-wrap items-center justify-between gap-space-3">
            <div>
              <h1 className="text-display-l font-black">Offlead UI kit</h1>
              <p className="text-small text-text-muted">Friendly Field · tokens, type and states</p>
            </div>
            <Segmented
              aria-label="Theme"
              value={theme}
              onChange={(v) => setTheme(v as ThemeChoice)}
              options={themeOptions}
            />
          </div>
        </header>

        <Section
          title="In context"
          note="A loop card the way it will appear: surface fill, 22px corners, no border, no shadow."
        >
          <div className="max-w-[420px] rounded-lg bg-surface p-space-3">
            <div className="flex flex-col gap-space-3">
              <div>
                <h3 className="text-subtitle font-extrabold">Pond and the long field</h3>
                <p className="text-small text-text-muted">2.9 km · 41 minutes</p>
              </div>
              <div className="flex flex-wrap gap-space-2">
                <Badge variant="estimate">Off-lead likely</Badge>
                <Badge variant="green">62% green</Badge>
                <Badge variant="pins">2 dog bins</Badge>
              </div>
              <Button>Start walk</Button>
            </div>
          </div>
        </Section>

        <Section title="Buttons" note="Primary has the 4px lip and drops 4px when pressed.">
          {(['primary', 'secondary', 'quiet'] as const).map((variant) => (
            <div key={variant} className="mb-space-5">
              <h3 className="mb-space-3 text-subtitle font-extrabold capitalize">{variant}</h3>
              <StateGrid>
                <Cell label="Default">
                  <Button variant={variant}>Start walk</Button>
                </Cell>
                <Cell label="Hover">
                  <Button variant={variant} demo="hover">
                    Start walk
                  </Button>
                </Cell>
                <Cell label="Focus-visible">
                  <Button variant={variant} demo="focus">
                    Start walk
                  </Button>
                </Cell>
                <Cell label="Pressed">
                  <Button variant={variant} demo="pressed">
                    Start walk
                  </Button>
                </Cell>
                <Cell label="Disabled">
                  <Button variant={variant} isDisabled>
                    Start walk
                  </Button>
                </Cell>
                <Cell label="Loading">
                  <Button variant={variant} isLoading>
                    Start walk
                  </Button>
                </Cell>
              </StateGrid>
            </div>
          ))}
        </Section>

        <Section title="Chips" note="40px pills for time options. Selected gets the 3px lip.">
          <StateGrid>
            <Cell label="Default">
              <Chip>30 min</Chip>
            </Cell>
            <Cell label="Hover">
              <Chip demo="hover">30 min</Chip>
            </Cell>
            <Cell label="Focus-visible">
              <Chip demo="focus">30 min</Chip>
            </Cell>
            <Cell label="Pressed">
              <Chip demo="pressed">30 min</Chip>
            </Cell>
            <Cell label="Selected">
              <Chip isSelected onChange={() => undefined}>
                30 min
              </Chip>
            </Cell>
            <Cell label="Disabled">
              <Chip isDisabled>30 min</Chip>
            </Cell>
            <Cell label="Toggle (try it)">
              <Chip isSelected={chipDemo} onChange={setChipDemo}>
                Dog park
              </Chip>
            </Cell>
          </StateGrid>
          <div className="mt-space-5">
            <Cell label="Group: one time option at a time">
              <ChipGroup
                aria-label="Walk length"
                selectedKeys={[time]}
                onSelectionChange={(keys) => {
                  const next = [...keys][0];
                  if (next) setTime(String(next));
                }}
              >
                {['20', '30', '40', '50'].map((m) => (
                  <Chip key={m} id={m}>
                    {m} min
                  </Chip>
                ))}
              </ChipGroup>
            </Cell>
          </div>
        </Section>

        <Section title="Segmented toggle" note="Time or Steps. The thumb slides over 200ms.">
          <StateGrid>
            <Cell label="Working (try it)">
              <Segmented
                aria-label="Goal type"
                value={mode}
                onChange={setMode}
                options={[
                  { value: 'time', label: 'Time' },
                  { value: 'steps', label: 'Steps' },
                ]}
              />
            </Cell>
            <Cell label="Focus-visible">
              <Segmented
                aria-label="Goal type, focus shown"
                defaultValue="steps"
                demoFocus="steps"
                options={[
                  { value: 'time', label: 'Time' },
                  { value: 'steps', label: 'Steps' },
                ]}
              />
            </Cell>
            <Cell label="Disabled">
              <Segmented
                aria-label="Goal type, disabled"
                isDisabled
                defaultValue="time"
                options={[
                  { value: 'time', label: 'Time' },
                  { value: 'steps', label: 'Steps' },
                ]}
              />
            </Cell>
          </StateGrid>
        </Section>

        <Section title="Badges" note="Shown on a surface card, as they appear in loop cards.">
          <div className="rounded-lg bg-surface p-space-3">
            <div className="flex flex-wrap gap-space-3">
              <Cell label="Green share">
                <Badge variant="green">62% green</Badge>
              </Cell>
              <Cell label="Off-lead estimate">
                <Badge variant="estimate">Off-lead likely</Badge>
              </Cell>
              <Cell label="Pins">
                <Badge variant="pins">2 dog bins</Badge>
              </Cell>
            </div>
          </div>
        </Section>

        <Section
          title="Type scale"
          note="Nunito for display, Figtree for body. Seven sizes, rem based."
        >
          <ul className="m-0 flex list-none flex-col gap-space-4 p-0">
            {typeScale.map((t) => (
              <li key={t.token} className="flex flex-col gap-1">
                <span className="text-caption font-semibold text-text-muted">
                  {t.token} · {t.spec}
                </span>
                <span className={t.className}>{t.sample}</span>
              </li>
            ))}
          </ul>
        </Section>

        <Section title="Colour" note="Values are read live from the active theme.">
          <Swatches theme={theme} />
        </Section>

        <Section title="Radius, spacing and lip">
          <div className="flex flex-wrap items-end gap-space-4">
            {[
              ['radius-sm', 'rounded-sm'],
              ['radius-md', 'rounded-md'],
              ['radius-lg', 'rounded-lg'],
              ['radius-pill', 'rounded-pill'],
            ].map(([name, cls]) => (
              <div key={name} className="flex flex-col gap-1">
                <span className={`h-14 w-20 bg-primary-soft ${cls}`} aria-hidden="true" />
                <span className="text-caption text-text-muted">{name}</span>
              </div>
            ))}
            <div className="flex flex-col gap-1">
              <span className="h-14 w-20 rounded-md bg-primary shadow-lip-lg" aria-hidden="true" />
              <span className="text-caption text-text-muted">lip-lg</span>
            </div>
            <div className="flex flex-col gap-1">
              <span
                className="h-10 w-20 rounded-pill bg-primary shadow-lip-sm"
                aria-hidden="true"
              />
              <span className="text-caption text-text-muted">lip-sm</span>
            </div>
          </div>
          <div className="mt-space-4 flex flex-wrap items-end gap-space-3">
            {[1, 2, 3, 4, 5, 6, 7].map((n) => (
              <div key={n} className="flex flex-col items-center gap-1">
                <span
                  aria-hidden="true"
                  className="rounded-sm bg-primary"
                  style={{ width: `var(--ol-space-${n})`, height: `var(--ol-space-${n})` }}
                />
                <span className="text-caption text-text-muted">space-{n}</span>
              </div>
            ))}
          </div>
        </Section>
      </div>
    </MotionConfig>
  );
}
