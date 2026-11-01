import { animate, motion, useMotionValue, useReducedMotion, type PanInfo } from 'motion/react';
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { cx, focusRing } from './cx';
import { useMediaQuery, WIDE_QUERY } from './useMediaQuery';
import { useScrollable } from './useScrollable';

export type SheetSnap = 'peek' | 'half' | 'full';

const ORDER: readonly SheetSnap[] = ['peek', 'half', 'full'];

/** Grab-handle strip: 36x4 pill inside a full-width target, 28px high (DESIGN.md §6). */
export const SHEET_HANDLE_HEIGHT = 28;
/**
 * `full` leaves the top of the map showing, for its controls. It is also the most `half` may
 * take: `half` is sized to its content, so that a card is never cut (at 130% text the card is
 * taller than the old 62% cap), and only a body taller than this scrolls.
 */
export const FULL_SHARE = 0.88;
/**
 * When the content cannot be whole at any snap (200% text: the heading and the buttons alone nearly
 * fill the screen), `half` stops chasing it and takes this share of the screen, so the map keeps
 * enough room to show the loop. The body scrolls, and `full` has all the room there is.
 */
export const SQUEEZED_SHARE = 0.78;
/** `half` shows at least this much body, even when the content is shorter. */
export const MIN_BODY = 96;
/** DESIGN.md §5 `dur-base`. */
export const SNAP_SECONDS = 0.25;
const EASE_OUT = [0.2, 0, 0, 1] as const;

export interface SheetMeasure {
  /** The sheet's container, in px. */
  container: number;
  /** Handle + header + footer: what `peek` shows. */
  chrome: number;
  /** The body's natural height: what `half` fits, up to a cap. */
  content: number;
  /**
   * How much of the container's top the sheet must never cover, in px: the screen's own controls
   * (Back, the credits) sit there. It never rises past `FULL_SHARE` either; the bigger limit wins.
   */
  reserve?: number;
}

/**
 * The three resting heights in px. Always peek <= half <= full <= container. `half` fits the
 * content when the content fits under the limit (the container less `reserve`); otherwise it is
 * `SQUEEZED_SHARE` and the body scrolls.
 */
export function sheetHeights({
  container,
  chrome,
  content,
  reserve,
}: SheetMeasure): Record<SheetSnap, number> {
  const peek = Math.min(chrome, container);
  const limit = sheetLimit({ container, chrome, content, reserve });
  const wanted = Math.max(chrome + content, peek + MIN_BODY);
  // A card that fits is never cut (C1). One that cannot fit anywhere leaves the map its room.
  const half =
    chrome + content <= limit
      ? Math.min(wanted, limit)
      : Math.min(limit, Math.max(peek + MIN_BODY, container * SQUEEZED_SHARE));
  const full = Math.min(container, Math.max(half, limit));
  return { peek, half, full };
}

/**
 * The tallest the sheet may be: never past the map's controls row (S1), and never more than
 * `FULL_SHARE` of the screen, so some map shows above it.
 */
export function sheetLimit({ container, chrome, reserve }: SheetMeasure): number {
  const peek = Math.min(chrome, container);
  return Math.max(peek, container - Math.max(reserve ?? 0, container * (1 - FULL_SHARE)));
}

/**
 * How much shorter the header gets when the sheet is squeezed (a 3 to 6 line heading at 200% text
 * drops a size). Leaving the squeezed state asks for this much spare room first, because the
 * header grows again when it does: without it the sheet would flip between the two forever.
 */
export const SQUEEZE_HYSTERESIS = 160;

/** Whether the content cannot be whole under the limit: the header then takes a smaller size. */
export function isSqueezed(measure: SheetMeasure, was: boolean): boolean {
  if (measure.container <= 0) return false;
  const over = measure.chrome + measure.content - sheetLimit(measure);
  return was ? over > -SQUEEZE_HYSTERESIS : over > 0;
}

/** The snap whose height is closest to `height`. */
export function nearestSnap(heights: Record<SheetSnap, number>, height: number): SheetSnap {
  let best: SheetSnap = 'peek';
  for (const snap of ORDER) {
    if (Math.abs(heights[snap] - height) < Math.abs(heights[best] - height)) best = snap;
  }
  return best;
}

/** One snap bigger (+1) or smaller (-1), stopping at the ends. */
export function stepSnap(snap: SheetSnap, direction: 1 | -1): SheetSnap {
  const next = ORDER.indexOf(snap) + direction;
  return ORDER[Math.min(ORDER.length - 1, Math.max(0, next))] as SheetSnap;
}

/** How far a flick carries the sheet, in seconds of its release velocity. */
const MOMENTUM_SECONDS = 0.15;

export interface SheetSettled {
  /** Visible height in px; 0 when docked (the panel has no height of its own). */
  height: number;
  snap: SheetSnap;
  docked: boolean;
}

export interface SheetProps {
  /** The region's accessible name. */
  label: string;
  /** Name of the grab handle, which also resizes the sheet from the keyboard. */
  handleLabel: string;
  snap: SheetSnap;
  onSnapChange: (snap: SheetSnap) => void;
  /** Always visible, even at `peek`. */
  header?: ReactNode;
  /** Always visible, pinned to the bottom. Keep the safe-area padding in it. */
  footer?: ReactNode;
  /** The body. `half` is sized to fit it. */
  children: ReactNode;
  /** More body, shown only at `full` (it doesn't count towards `half`). */
  expanded?: ReactNode;
  /**
   * Rides on the sheet's top edge, outside it (not clipped, always visible whatever the snap).
   * For map controls, like a re-centre button. Its box doesn't catch pointer events (the map
   * stays draggable under it): what is clickable in it sets `pointer-events: auto`. Bottom
   * sheet only.
   */
  aboveEdge?: ReactNode;
  /**
   * Px at the top of the sheet's container that it never covers (the screen's Back button and
   * map controls). Without it, the sheet stops at `FULL_SHARE` of the container.
   */
  topReserve?: number;
  /** Names the body when it scrolls (it then takes a tab stop, so a keyboard can scroll it). */
  bodyLabel?: string;
  /** Fires when the sheet is at rest (first layout, after a snap or a window resize). */
  onSettled?: (info: SheetSettled) => void;
  className?: string;
}

/**
 * The bottom sheet over the map (DESIGN.md §6): `bg`, `radius-lg` top corners,
 * a grab handle and the `sheet` shadow. Snaps to peek / half / full over 250 ms
 * (instantly under reduced motion); while the handle is dragged it follows the
 * finger. The handle is a button, so Enter, Space and the arrow keys resize it
 * too. From 768px it is a docked 420px panel instead (DESIGN.md §3).
 *
 * It sizes itself against its parent, which must be `position: relative` and
 * as tall as the screen.
 */
export function Sheet({
  label,
  handleLabel,
  snap,
  onSnapChange,
  header,
  footer,
  children,
  expanded,
  aboveEdge,
  topReserve,
  bodyLabel,
  onSettled,
  className,
}: SheetProps) {
  const docked = useMediaQuery(WIDE_QUERY);
  const reduced = useReducedMotion();
  const root = useRef<HTMLElement>(null);
  const headerRef = useRef<HTMLDivElement>(null);
  const footerRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [measure, setMeasure] = useState<SheetMeasure>({ container: 0, chrome: 0, content: 0 });
  const [bodyRef, bodyScrolls] = useScrollable<HTMLDivElement>();
  const [squeezed, setSqueezed] = useState(false);
  const height = useMotionValue(0);
  const placed = useRef(false);
  const dragging = useRef(false);
  const panned = useRef(false);
  const startHeight = useRef(0);

  const live = useRef({ onSettled, onSnapChange });
  useEffect(() => {
    live.current = { onSettled, onSnapChange };
  });

  // -- measure the container and the parts, and keep measuring ----------------
  useLayoutEffect(() => {
    const parent = root.current?.parentElement;
    if (!parent || docked) return;
    const read = () => {
      const next: SheetMeasure = {
        container: parent.clientHeight,
        chrome:
          SHEET_HANDLE_HEIGHT +
          (headerRef.current?.offsetHeight ?? 0) +
          (footerRef.current?.offsetHeight ?? 0),
        content: contentRef.current?.offsetHeight ?? 0,
      };
      setMeasure((old) =>
        old.container === next.container &&
        old.chrome === next.chrome &&
        old.content === next.content
          ? old
          : next,
      );
    };
    read();
    const observer = new ResizeObserver(read);
    for (const el of [parent, headerRef.current, footerRef.current, contentRef.current]) {
      if (el) observer.observe(el);
    }
    return () => observer.disconnect();
  }, [docked]);

  const sized = { ...measure, reserve: topReserve };
  const heights = sheetHeights(sized);
  const nowSqueezed = isSqueezed(sized, squeezed);
  if (nowSqueezed !== squeezed) setSqueezed(nowSqueezed);
  const target = heights[snap];
  const measured = measure.container > 0;

  // -- move to the snap height -------------------------------------------------
  useEffect(() => {
    const el = root.current;
    if (docked) {
      placed.current = false;
      live.current.onSettled?.({ height: 0, snap, docked: true });
      return;
    }
    if (!measured || dragging.current) return;
    if (!placed.current) {
      placed.current = true;
      height.set(target);
      if (el) el.dataset.settled = 'true';
      live.current.onSettled?.({ height: target, snap, docked: false });
      return;
    }
    let cancelled = false;
    if (el) el.dataset.settled = 'false';
    const controls = animate(
      height,
      target,
      reduced ? { duration: 0 } : { duration: SNAP_SECONDS, ease: EASE_OUT },
    );
    void controls.then(() => {
      if (cancelled) return;
      if (el) el.dataset.settled = 'true';
      live.current.onSettled?.({ height: target, snap, docked: false });
    });
    return () => {
      cancelled = true;
      controls.stop();
    };
  }, [docked, measured, target, snap, reduced, height]);

  // -- the handle ----------------------------------------------------------------
  const clamp = (value: number) => Math.min(heights.full, Math.max(heights.peek, value));

  const onPanStart = () => {
    dragging.current = true;
    panned.current = true;
    startHeight.current = height.get();
    height.stop();
    if (root.current) root.current.dataset.settled = 'false';
  };
  const onPan = (_: unknown, info: PanInfo) => {
    // Dragging up (negative y) makes the sheet taller.
    height.set(clamp(startHeight.current - info.offset.y));
  };
  const onPanEnd = (_: unknown, info: PanInfo) => {
    dragging.current = false;
    const thrown = height.get() - info.velocity.y * MOMENTUM_SECONDS;
    const next = nearestSnap(heights, clamp(thrown));
    if (next === snap) {
      // Same snap: the effect won't run, so glide back by hand.
      void animate(
        height,
        target,
        reduced ? { duration: 0 } : { duration: SNAP_SECONDS, ease: EASE_OUT },
      );
      if (root.current) root.current.dataset.settled = 'true';
    } else {
      live.current.onSnapChange(next);
    }
  };
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    event.preventDefault();
    live.current.onSnapChange(stepSnap(snap, event.key === 'ArrowUp' ? 1 : -1));
  };
  const onClick = () => {
    if (panned.current) {
      panned.current = false;
      return;
    }
    live.current.onSnapChange(snap === 'half' ? 'full' : 'half');
  };

  const body = (
    <>
      <div ref={contentRef}>{children}</div>
      {!docked && snap === 'full' ? expanded : null}
      {docked ? expanded : null}
    </>
  );

  if (docked) {
    return (
      <section
        ref={root}
        aria-label={label}
        data-testid="sheet"
        data-sheet-mode="panel"
        className={cx(
          'flex h-full w-[420px] shrink-0 flex-col bg-bg text-text shadow-sheet',
          className,
        )}
      >
        <div ref={headerRef}>{header}</div>
        <div
          ref={bodyRef}
          role={bodyScrolls ? 'group' : undefined}
          aria-label={bodyScrolls ? (bodyLabel ?? label) : undefined}
          tabIndex={bodyScrolls ? 0 : undefined}
          className={cx('min-h-0 flex-1 overflow-y-auto', bodyScrolls && focusRing)}
        >
          {body}
        </div>
        <div ref={footerRef}>{footer}</div>
      </section>
    );
  }

  return (
    <motion.section
      ref={root}
      aria-label={label}
      data-testid="sheet"
      data-sheet-mode="sheet"
      data-snap={snap}
      data-squeezed={squeezed ? 'true' : 'false'}
      style={measured ? { height } : undefined}
      className={cx('group/sheet absolute inset-x-0 bottom-0 z-10', className)}
    >
      {aboveEdge && (
        <div className="pointer-events-none absolute inset-x-0 bottom-full">{aboveEdge}</div>
      )}
      <div className="flex h-full flex-col overflow-hidden rounded-t-lg bg-bg text-text shadow-sheet">
        <motion.button
          type="button"
          aria-label={handleLabel}
          aria-expanded={snap !== 'peek'}
          data-testid="sheet-handle"
          onPointerDown={() => {
            panned.current = false;
          }}
          onPanStart={onPanStart}
          onPan={onPan}
          onPanEnd={onPanEnd}
          onClick={onClick}
          onKeyDown={onKeyDown}
          style={{ height: SHEET_HANDLE_HEIGHT, touchAction: 'none' }}
          className={cx(
            'relative flex w-full shrink-0 cursor-grab items-center justify-center bg-transparent',
            // 28 px to see, 48 to press: the extra 20 reaches down into the header, inside the sheet
            // (above it, the sheet's overflow-hidden clipped it).
            'before:absolute before:inset-x-0 before:top-0 before:-bottom-5 before:content-[""]',
            focusRing,
          )}
        >
          <span aria-hidden="true" className="h-1 w-9 rounded-pill bg-border-strong" />
        </motion.button>
        <div ref={headerRef}>{header}</div>
        <div
          ref={bodyRef}
          inert={snap === 'peek'}
          role={bodyScrolls ? 'group' : undefined}
          aria-label={bodyScrolls ? (bodyLabel ?? label) : undefined}
          tabIndex={bodyScrolls ? 0 : undefined}
          className={cx('min-h-0 flex-1 overflow-y-auto', bodyScrolls && focusRing)}
        >
          {body}
        </div>
        <div ref={footerRef}>{footer}</div>
      </div>
    </motion.section>
  );
}
