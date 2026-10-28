// T25: the /dev/teemo gallery. Every pose at 120 px and 48 px, the sticker on
// the share-card green, and the canvas drawing the share renderer uses.
// Dev only. `?pose=celebrate&size=240` shows one pose large (for GIFs).
import { useEffect, useRef, useState } from 'react';
import { drawTeemo, readTeemoPalette } from '../ui/teemo/canvas';
import { Teemo, TEEMO_POSES, type TeemoPose } from '../ui/teemo/Teemo';

const POSE_NOTES: Record<TeemoPose, string> = {
  idle: 'Home greeting: breathes, blinks, one wag; still after 5 s',
  sniff: 'Loading loops: sniffs while loading',
  celebrate: 'Summary: one hop on spring-teemo and a wag',
  rest: 'Empty states: lying down, eyes shut',
  oops: 'Errors and not found: a gentle head tilt',
};

function CanvasSticker({ pose }: { pose: TeemoPose }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    drawTeemo(ctx, pose, { x: 10, y: 10, size: 180 }, readTeemoPalette(), { outline: 6 });
  }, [pose]);
  return <canvas ref={ref} width={200} height={200} className="size-[100px]" />;
}

export default function TeemoGallery() {
  const params = new URLSearchParams(window.location.search);
  const single = params.get('pose') as TeemoPose | null;
  const [run, setRun] = useState(0);

  if (single && (TEEMO_POSES as readonly string[]).includes(single)) {
    const size = Number(params.get('size') ?? 240);
    return (
      <div className="flex min-h-dvh items-center justify-center bg-bg p-space-4">
        <button type="button" onClick={() => setRun((r) => r + 1)} aria-label="Replay">
          <Teemo key={run} pose={single} size={size} />
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-space-4 bg-bg p-space-3 text-text">
      <h1 className="font-display text-title font-black">Teemo</h1>
      <button
        type="button"
        className="self-start rounded-md bg-primary-soft px-space-3 py-space-2 text-primary"
        onClick={() => setRun((r) => r + 1)}
      >
        Replay
      </button>
      <ul className="m-0 flex list-none flex-col gap-space-3 p-0">
        {TEEMO_POSES.map((pose) => (
          <li
            key={`${pose}-${run}`}
            data-pose-row={pose}
            className="flex flex-wrap items-end gap-space-3 rounded-lg bg-surface p-space-3"
          >
            <Teemo pose={pose} size={120} />
            <Teemo pose={pose} size={48} />
            <div className="rounded-md bg-[var(--ol-share-bg)] p-space-2">
              <Teemo pose={pose} size={96} outline="always" />
            </div>
            <div className="rounded-md bg-[var(--ol-share-bg)] p-space-2">
              <CanvasSticker pose={pose} />
            </div>
            <p className="m-0 min-w-40 flex-1 text-small text-text-muted">
              <strong className="text-text">{pose}</strong> · {POSE_NOTES[pose]}
            </p>
          </li>
        ))}
      </ul>
    </div>
  );
}
