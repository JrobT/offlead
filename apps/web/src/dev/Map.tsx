// T8 owns this file: the /dev/map page (T7's registry serves src/dev/*.tsx by file name). Dev only.
//
// Shows <WalkMap> with two London fixture loops (Clapham Common and Greenwich
// Park, from packages/core/test-fixtures; never anyone's real walks) and a
// control for every map behaviour: replay the draw, fly to the loop, switch
// theme, and drag the walked part along the loop.
//
// ?fallbackPmtiles=<url> configures the basemap fallback, and ?capture=1 keeps the
// canvas readable for screenshots (the e2e tests use both).
import type { Line } from '@offlead/core';
import { useEffect, useMemo, useRef, useState } from 'react';
import loops from '../../../../packages/core/test-fixtures/loops.json';
import { pointAtFraction, WalkMap, type BasemapStatus, type WalkMapHandle } from '../lib/map';
import { Button } from '../ui/Button';
import { Chip } from '../ui/Chip';
import { Segmented } from '../ui/Segmented';

type ThemeChoice = 'system' | 'light' | 'dark';
type LoopId = 'clapham' | 'greenwich';

const LOOPS: Record<LoopId, { name: string; line: Line }> = {
  clapham: { name: 'Clapham Common', line: loops.claphamCommon.coordinates as Line },
  greenwich: { name: 'Greenwich Park', line: loops.greenwichStreets.coordinates as Line },
};

/** A made-up "recorded" track: the first 70% of the Clapham loop, nudged a few metres. */
function fakeTrack(): Line {
  const line = LOOPS.clapham.line;
  return line
    .slice(0, Math.floor(line.length * 0.7))
    .map(([lng, lat]) => [lng + 0.00006, lat - 0.00003]);
}

export default function MapDevPage() {
  // Read once: the page's options don't change while it is open.
  const [{ fallback, capture }] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    const pmtilesUrl = params.get('fallbackPmtiles');
    return {
      fallback: pmtilesUrl ? { pmtilesUrl } : null,
      capture: params.get('capture') === '1',
    };
  });

  const map = useRef<WalkMapHandle>(null);
  const [theme, setTheme] = useState<ThemeChoice>('system');
  const [loop, setLoop] = useState<LoopId>('clapham');
  const [walkedOn, setWalkedOn] = useState(false);
  const [walked, setWalked] = useState(40);
  const [trackOn, setTrackOn] = useState(false);
  const [basemap, setBasemap] = useState<BasemapStatus>('loading');
  const track = useMemo(() => fakeTrack(), []);
  // The walker stands where the walked part ends.
  const position = useMemo(
    () => (walkedOn ? pointAtFraction(LOOPS[loop].line, walked / 100) : null),
    [walkedOn, loop, walked],
  );
  const fps = useFps();

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'system') root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', theme);
  }, [theme]);

  // The e2e tests and a person with the console can drive the map directly.
  useEffect(() => {
    const w = window as unknown as { __walkMap?: WalkMapHandle | null };
    const timer = window.setInterval(() => {
      w.__walkMap = map.current;
    }, 100);
    return () => {
      window.clearInterval(timer);
      w.__walkMap = null;
    };
  }, []);

  return (
    <div className="flex h-full flex-col bg-bg text-text">
      <header className="flex flex-wrap items-center justify-between gap-space-2 px-space-3 pb-space-2 pt-[max(var(--ol-space-2),env(safe-area-inset-top))]">
        <div>
          <h1 className="text-subtitle font-black">Map</h1>
          <p className="text-caption text-text-muted">
            WalkMap · basemap <span data-testid="basemap-status">{basemap}</span> ·{' '}
            <span data-testid="fps">{fps}</span> fps
          </p>
        </div>
        <Segmented
          aria-label="Theme"
          value={theme}
          onChange={(v) => setTheme(v as ThemeChoice)}
          options={[
            { value: 'system', label: 'Auto' },
            { value: 'light', label: 'Light' },
            { value: 'dark', label: 'Dark' },
          ]}
        />
      </header>

      <WalkMap
        ref={map}
        className="min-h-0 flex-1"
        aria-label="Fixture loop map"
        route={LOOPS[loop].line}
        walked={walkedOn ? walked / 100 : null}
        position={position}
        track={trackOn ? track : null}
        fallback={fallback}
        preserveDrawingBuffer={capture}
        padding={{ top: 32, bottom: 32, left: 32, right: 32 }}
        onBasemapStatus={setBasemap}
      />

      <section
        aria-label="Map controls"
        className="flex flex-col gap-space-2 bg-bg px-space-3 pt-space-3 pb-[max(var(--ol-space-3),env(safe-area-inset-bottom))] shadow-sheet"
      >
        <div className="flex flex-wrap items-center gap-space-2">
          <Segmented
            aria-label="Loop"
            value={loop}
            onChange={(v) => setLoop(v as LoopId)}
            options={(Object.keys(LOOPS) as LoopId[]).map((id) => ({
              value: id,
              label: LOOPS[id].name,
            }))}
          />
        </div>
        <div className="flex flex-wrap items-center gap-space-2">
          <Button variant="secondary" onPress={() => map.current?.replayDraw()}>
            Replay draw
          </Button>
          <Button variant="secondary" onPress={() => map.current?.flyToLoop()}>
            Fly to loop
          </Button>
          <Chip isSelected={walkedOn} onChange={setWalkedOn}>
            Walked part
          </Chip>
          <Chip isSelected={trackOn} onChange={setTrackOn}>
            Track
          </Chip>
        </div>
        <label className="flex items-center gap-space-3 text-small text-text-muted">
          <span className="w-[8.5rem] shrink-0">Walked: {walked}%</span>
          <input
            type="range"
            min={0}
            max={100}
            value={walked}
            disabled={!walkedOn}
            onChange={(e) => setWalked(Number(e.target.value))}
            className="h-touch min-w-0 flex-1 accent-primary"
          />
        </label>
      </section>
    </div>
  );
}

/** Frames per second over the last second: the pan-smoothness readout. */
function useFps(): number {
  const [fps, setFps] = useState(0);
  useEffect(() => {
    let frames = 0;
    let last = performance.now();
    let raf = requestAnimationFrame(function tick(now) {
      frames += 1;
      if (now - last >= 1000) {
        setFps(Math.round((frames * 1000) / (now - last)));
        frames = 0;
        last = now;
      }
      raf = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(raf);
  }, []);
  return fps;
}
