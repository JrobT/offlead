// T17 dev page (/dev/share): the share composer on a made-up London walk, the
// refused-photo variant, and all renderer outputs side by side (the sticker over
// a light and a dark photo). Dev only.
import { useEffect, useRef, useState } from 'react';
import samplePhotoUrl from '../features/share/fixtures/sample-photo.jpg?url';
import darkPhotoUrl from '../features/share/fixtures/sample-photo-dark.jpg?url';
import { londonWalk } from '../features/share/fixtures/londonWalk';
import { ShareComposer } from '../features/share/ShareComposer';
import { CARD_LAYOUTS, CARD_STYLES, type Units } from '../features/share/shareTypes';
import { Segmented } from '../ui/Segmented';

// The dev page uses a fixed time zone so screenshots do not depend on the machine.
const TIME_ZONE = 'Europe/London';

interface Output {
  key: string;
  title: string;
  layout?: (typeof CARD_LAYOUTS)[number];
  style?: (typeof CARD_STYLES)[number];
}

const outputs: Output[] = [
  ...CARD_STYLES.flatMap((style) =>
    CARD_LAYOUTS.map((layout) => ({
      key: `${layout}-${style}`,
      title: `${layout} / ${style}`,
      layout,
      style,
    })),
  ),
  { key: 'sticker', title: 'sticker over a light photo' },
  { key: 'sticker-dark', title: 'sticker over a dark photo' },
];

const isSticker = (key: string) => key.startsWith('sticker');

function AllOutputs({ units }: { units: Units }) {
  const refs = useRef<Record<string, HTMLCanvasElement | null>>({});
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [{ renderCard, renderSticker }, blob] = await Promise.all([
        import('../features/share/renderCard'),
        fetch(samplePhotoUrl).then((r) => r.blob()),
      ]);
      const photo = await createImageBitmap(blob);
      for (const o of outputs) {
        const canvas = refs.current[o.key];
        if (!canvas || cancelled) continue;
        if (o.layout && o.style) {
          await renderCard(londonWalk, {
            layout: o.layout,
            style: o.style,
            units,
            photo,
            canvas,
            timeZone: TIME_ZONE,
          });
        } else {
          await renderSticker(londonWalk, { units, canvas, timeZone: TIME_ZONE });
        }
        canvas.dataset.rendered = 'true';
      }
      photo.close();
    })().catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
    return () => {
      cancelled = true;
    };
  }, [units]);

  return (
    <>
      {error && (
        <p role="alert" className="font-body text-small text-error">
          {error}
        </p>
      )}
      <ul className="grid grid-cols-2 gap-space-3 sm:grid-cols-4">
        {outputs.map((o) => (
          <li key={o.key} className="flex flex-col gap-space-2">
            <div
              className="overflow-hidden rounded-md bg-cover bg-center"
              style={
                isSticker(o.key)
                  ? {
                      backgroundImage: `url(${o.key === 'sticker' ? samplePhotoUrl : darkPhotoUrl})`,
                    }
                  : undefined
              }
            >
              <canvas
                ref={(el) => {
                  refs.current[o.key] = el;
                }}
                data-testid={`output-${o.key}`}
                role="img"
                aria-label={`Share card output: ${o.title}`}
                className={
                  isSticker(o.key) ? 'block w-full p-space-2' : 'block aspect-[9/16] w-full'
                }
              />
            </div>
            <p className="font-body text-small text-text-muted">{o.title}</p>
          </li>
        ))}
      </ul>
    </>
  );
}

export default function Share() {
  const [units, setUnits] = useState<Units>('km');

  return (
    <main className="mx-auto flex max-w-[960px] flex-col gap-space-6 p-space-3 pb-space-7">
      <header className="flex flex-col gap-space-3">
        <h1 className="font-display text-display-l font-black">Share cards</h1>
        <p className="font-body text-body text-text-muted">
          A made-up walk on a London common. Dev only: the composer, then every renderer output.
        </p>
        <Segmented
          aria-label="Units"
          className="self-start"
          value={units}
          onChange={(v) => setUnits(v as Units)}
          options={[
            { value: 'km', label: 'km' },
            { value: 'mi', label: 'mi' },
          ]}
        />
      </header>

      <section className="flex flex-col gap-space-3" aria-labelledby="composer-title">
        <h2 id="composer-title" className="font-display text-title font-extrabold">
          Composer
        </h2>
        <ShareComposer
          data={londonWalk}
          units={units}
          timeZone={TIME_ZONE}
          label="Share your walk"
        />
      </section>

      <section className="flex flex-col gap-space-3" aria-labelledby="refused-title">
        <h2 id="refused-title" className="font-display text-title font-extrabold">
          Composer, photo access refused
        </h2>
        <ShareComposer
          data={londonWalk}
          units={units}
          photoAccess="refused"
          label="Share your walk, photos refused"
          timeZone={TIME_ZONE}
          initialLayout="teemo"
        />
      </section>

      <section className="flex flex-col gap-space-3" aria-labelledby="outputs-title">
        <h2 id="outputs-title" className="font-display text-title font-extrabold">
          All outputs
        </h2>
        <AllOutputs units={units} />
      </section>
    </main>
  );
}
