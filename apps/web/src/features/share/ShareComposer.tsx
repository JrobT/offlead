// The share card (S1, SPEC J3/F7, DESIGN.md section 8 "The summary is the
// card"): the live story-sized card, the same pixels that are shared, in a snap
// scroller with its 3 layouts side by side and dots under it; "Add a photo" on
// the card; "Share to stories" (with a `share` provider) and "Save image".
//
// Rendering stays off the hot path: each layout is rendered once per look (the
// style, the photo, the data), the one shown first and the others when the
// phone is idle, and Share and Save export the canvas that is on screen. With
// `intro`, the first card draws itself in: its plate is rendered once and only
// the route and the numbers are drawn per frame (renderCardIntro).
import { Camera } from '@phosphor-icons/react/dist/csr/Camera';
import { DownloadSimple } from '@phosphor-icons/react/dist/csr/DownloadSimple';
import { ShareFat } from '@phosphor-icons/react/dist/csr/ShareFat';
import { X } from '@phosphor-icons/react/dist/csr/X';
import { animate, useReducedMotion } from 'motion/react';
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { Button as AriaButton } from 'react-aria-components';
import { isLocked } from '../../lib/entitlement/limits';
import { useEntitlement } from '../../lib/entitlement/useEntitlement';
import { LockChip } from '../unlock/LockChip';
import { openPaywall } from '../unlock/paywallStore';
import { unlockStrings } from '../unlock/unlockStrings';
import { cubicBezier, easeInOut, routeDrawDuration } from '../../lib/map/motion';
import type { ShareProvider } from '../../lib/platform/types';
import { trackShareSent } from '../../lib/telemetry';
import { Button } from '../../ui/Button';
import { cx, focusRing } from '../../ui/cx';
import { ease } from '../../ui/motion/tokens';
import { cardText, describeCard, localDateStamp } from './cardText';
import { decodePhoto } from './decodePhoto';
import { downloadBlob } from './downloadBlob';
import { shareStrings } from './shareStrings';
import {
  CARD_LAYOUTS,
  type CardLayout,
  type CardStyle,
  type ShareCardData,
  type Units,
} from './shareTypes';

/** DESIGN.md section 5: the card's numbers count up over 600 ms (the summary's count-up). */
export const COUNT_UP_MS = 600;
const easeOut = cubicBezier(...ease.out);

export interface ComposerNotice {
  kind: 'saved' | 'error';
  text: string;
}

export interface ShareComposerProps {
  data: ShareCardData;
  units?: Units;
  /**
   * Who owns this: the screen that mounts the card, because only it can ask the OS. Pass
   * `refused` when the photo library or camera permission was denied and only the graphic card
   * is offered. The card also turns itself to the refused path (and calls
   * `onPhotoAccessChange`) when the photo picker errors. Closing the picker with nothing picked
   * keeps the option and says the graphic card works on its own.
   */
  photoAccess?: 'available' | 'refused';
  onPhotoAccessChange?: (access: 'refused') => void;
  /**
   * Receives the PNG for "Save image". The default is `share.saveImage` when
   * there is a `share` provider, otherwise a download.
   */
  onSave?: (blob: Blob, fileName: string) => void | Promise<void>;
  /** The platform's share delivery (T18). Without one there is no "Share to stories". */
  share?: ShareProvider;
  /** Time zone for the date on the card and the file name (tests pin this). */
  timeZone?: string;
  /** Metres trimmed off each end of the route (default 200, see renderCard). */
  privacyTrimMeters?: number;
  initialLayout?: CardLayout;
  /** Accessible name of the region; give each card on a page its own. */
  label?: string;
  /** Draw the first card in: its route draws and its numbers count up (the summary). */
  intro?: boolean;
  /** Called once, when the first card shown is fully drawn (after its draw-in). */
  onCardReady?: () => void;
  /** A control over the card's top band (the summary's heart). */
  cardOverlay?: ReactNode;
  /** Shown between the card and the actions (the summary's chips). */
  children?: ReactNode;
  /** A line for the status under the actions, from the screen (a new object each time). */
  message?: ComposerNotice | null;
}

const SWIPE_DISTANCE = 48;

/** The renderer is a lazy chunk: fetched once, on first use, so the shell stays small. */
let renderer: Promise<typeof import('./renderCard')> | undefined;
const loadRenderer = () => (renderer ??= import('./renderCard'));
let shareImage: Promise<typeof import('./shareImage')> | undefined;
const loadShareImage = () => (shareImage ??= import('./shareImage'));

/** Resolves when the browser is idle (soon, where it cannot say). */
function whenIdle(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof requestIdleCallback === 'function')
      requestIdleCallback(() => resolve(), { timeout: 800 });
    else setTimeout(resolve, 50);
  });
}

const clampIndex = (i: number) => Math.min(CARD_LAYOUTS.length - 1, Math.max(0, i));

/**
 * The focus ring for controls over the card: the app's `accent` ring would sit on pine (or a
 * photo) at under 3:1, so it is `share-ink` with a `share-scrim` halo, which reads on both.
 */
export const onCardFocusRing =
  'outline-none focusring:outline-solid focusring:outline-2 focusring:outline-offset-2 ' +
  'focusring:outline-[var(--ol-share-ink)] focusring:shadow-[0_0_0_6px_var(--ol-share-scrim)]';

/** A pill over the card, in the card's own colours (DESIGN.md section 8). */
const onCardPill =
  'ol-press relative inline-flex min-h-chip cursor-pointer items-center justify-center gap-space-1 rounded-pill ' +
  'bg-[var(--ol-share-ink)] font-body text-small font-semibold text-[var(--ol-share-bg)] select-none ' +
  'before:absolute before:inset-x-0 before:-inset-y-space-1 before:content-[""]';

export function ShareComposer({
  data,
  units = 'km',
  photoAccess = 'available',
  onPhotoAccessChange,
  onSave,
  share,
  timeZone,
  privacyTrimMeters,
  initialLayout = 'route',
  label,
  intro = false,
  onCardReady,
  cardOverlay,
  children,
  message,
}: ShareComposerProps) {
  const t = shareStrings.composer;
  const { unlocked } = useEntitlement();
  const reduced = useReducedMotion() ?? false;
  const [index, setIndex] = useState(() => clampIndex(CARD_LAYOUTS.indexOf(initialLayout)));
  const layout: CardLayout = CARD_LAYOUTS[index] ?? 'route';
  // The free version has layout 1 only, and no photo on the card (any layout).
  const photoLocked = isLocked('share-layouts', unlocked);
  const layoutLocked = index > 0 && photoLocked;
  const [photo, setPhoto] = useState<ImageBitmap | null>(null);
  const [photoError, setPhotoError] = useState(false);
  const [photoCancelled, setPhotoCancelled] = useState(false);
  const [pickerRefused, setPickerRefused] = useState(false);
  const [drawing, setDrawing] = useState(true);
  const [entering, setEntering] = useState(intro && !reduced);
  const [saving, setSaving] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [notice, setNotice] = useState<ComposerNotice | null>(null);
  const slider = useRef<HTMLDivElement>(null);
  const canvases = useRef<(HTMLCanvasElement | null)[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);
  const swipeStart = useRef<{ x: number; y: number } | null>(null);
  /** The layout a smooth scroll is heading for; scroll events on the way are ignored. */
  const target = useRef<number | null>(null);
  const descriptionId = useId();

  const photoAllowed = photoAccess === 'available' && !pickerRefused;
  const style: CardStyle = photoAllowed && photo ? 'photo' : 'graphic';
  const layoutName = t.layouts[layout];
  const summary = describeCard(cardText(data, units, timeZone));
  const fileName = `offlead-walk-${localDateStamp(data.startedAt, timeZone)}.png`;
  const save =
    onSave ??
    (share
      ? (png: Blob, name: string) => share.saveImage({ png, fileName: name }, name)
      : downloadBlob);

  // What the cards show. A new object whenever any of it changes, so each canvas knows whether
  // it holds the current look.
  const look = useMemo(
    () => ({ data, style, photo, units, timeZone, privacyTrimMeters }),
    [data, style, photo, units, timeZone, privacyTrimMeters],
  );
  const lookRef = useRef(look);
  useLayoutEffect(() => {
    lookRef.current = look;
  });
  /** The look each canvas holds. */
  const drawnFor = useRef<Partial<Record<CardLayout, object>>>({});
  /** Renders run one at a time, in order, so a later one always lands last. */
  const chain = useRef<Promise<void>>(Promise.resolve());
  /** The latest scheduled render of each layout, for Share and Save to wait on. */
  const jobs = useRef<Partial<Record<CardLayout, Promise<void>>>>({});
  const introPlayed = useRef(false);
  const stopIntro = useRef<(() => void) | null>(null);
  const cardReady = useRef(onCardReady);
  useLayoutEffect(() => {
    cardReady.current = onCardReady;
  });
  const readySent = useRef(false);

  // Fetch the share chunk early: the Web Share API needs the tap's activation,
  // which runs out a few seconds after the tap.
  useEffect(() => {
    if (share) void loadShareImage().catch(() => undefined);
  }, [share]);

  // A new line from the screen replaces the status (React's pattern for state that follows a prop).
  const [lastMessage, setLastMessage] = useState(message);
  if (message !== lastMessage) {
    setLastMessage(message);
    if (message) setNotice(message);
  }

  // Render the cards: the one shown first, then the others when the phone is idle.
  useEffect(() => {
    let cancelled = false;
    const shown = layout;
    setDrawing(drawnFor.current[shown] !== look);
    const order = [shown, ...CARD_LAYOUTS.filter((l) => l !== shown)];
    for (const l of order) {
      const job = chain.current.then(async () => {
        if (cancelled || drawnFor.current[l] === look) {
          if (!cancelled && l === shown) setDrawing(false);
          return;
        }
        if (l !== shown) await whenIdle();
        const canvas = canvases.current[CARD_LAYOUTS.indexOf(l)];
        if (cancelled || !canvas) return;
        const m = await loadRenderer();
        if (cancelled) return;
        const opts = { layout: l, style, units, photo, timeZone, privacyTrimMeters, canvas };
        if (intro && !reduced && !introPlayed.current && l === shown) {
          introPlayed.current = true;
          const card = await m.renderCardIntro(data, opts);
          if (cancelled) return;
          // How far the numbers have counted, in %, for e2e (DESIGN.md section 5, "settled").
          slider.current?.setAttribute('data-count', '0');
          const routeMs = routeDrawDuration(data.distanceM);
          const total = Math.max(routeMs, COUNT_UP_MS);
          await new Promise<void>((resolve) => {
            const controls = animate(0, total, {
              duration: total / 1000,
              ease: 'linear',
              onUpdate: (ms) => {
                const counted = easeOut(Math.min(1, ms / COUNT_UP_MS));
                card.frame(easeInOut(Math.min(1, ms / routeMs)), counted);
                slider.current?.setAttribute('data-count', String(Math.round(counted * 100)));
              },
              onComplete: () => resolve(),
            });
            stopIntro.current = () => {
              controls.stop();
              resolve();
            };
          });
          stopIntro.current = null;
          if (cancelled) return;
        }
        await m.renderCard(data, opts);
        drawnFor.current[l] = look;
        slider.current?.setAttribute('data-count', '100');
        if (cancelled || l !== shown) return;
        setDrawing(false);
        setEntering(false);
        if (!readySent.current) {
          readySent.current = true;
          cardReady.current?.();
        }
      });
      jobs.current[l] = job.catch(() => {
        if (!cancelled) {
          setDrawing(false);
          setEntering(false);
          setNotice({ kind: 'error', text: t.drawFailed });
        }
      });
      chain.current = jobs.current[l];
    }
    return () => {
      cancelled = true;
      stopIntro.current?.();
    };
  }, [
    look,
    layout,
    data,
    style,
    photo,
    units,
    timeZone,
    privacyTrimMeters,
    intro,
    reduced,
    t.drawFailed,
  ]);

  // Free the decoded photo when it is replaced or the card goes.
  useEffect(() => () => photo?.close(), [photo]);

  // Start on the initial layout without scrolling to it, and stay on the current one when the
  // card changes size (the card follows `svh`, which moves with the browser's bars; a resize
  // can leave the scroller at another card, or at the start).
  const indexRef = useRef(index);
  useLayoutEffect(() => {
    indexRef.current = index;
  });
  useLayoutEffect(() => {
    const el = slider.current;
    if (!el) return;
    const align = () => {
      if (target.current !== null || el.clientWidth === 0) return;
      const left = indexRef.current * el.clientWidth;
      if (Math.abs(el.scrollLeft - left) >= 1) el.scrollLeft = left;
    };
    align();
    if (typeof ResizeObserver !== 'function') return;
    const observer = new ResizeObserver(align);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const goTo = useCallback(
    (i: number) => {
      const next = clampIndex(i);
      setIndex(next);
      const el = slider.current;
      if (!el || typeof el.scrollTo !== 'function') return;
      const left = next * el.clientWidth;
      if (Math.abs(el.scrollLeft - left) < 1) return;
      target.current = next;
      el.scrollTo({ left, behavior: reduced ? 'instant' : 'smooth' });
    },
    [reduced],
  );

  /** The layout follows the scroller (a swipe, or a smooth scroll arriving). */
  const onScroll = () => {
    const el = slider.current;
    if (!el || el.clientWidth === 0) return;
    const at = clampIndex(Math.round(el.scrollLeft / el.clientWidth));
    if (target.current !== null) {
      if (at === target.current) target.current = null;
      return;
    }
    if (at !== index) setIndex(at);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') goTo(index + 1);
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') goTo(index - 1);
    else if (e.key === 'Home') goTo(0);
    else if (e.key === 'End') goTo(CARD_LAYOUTS.length - 1);
    else return;
    e.preventDefault();
  };

  // A touch swipe is the scroller's own; a mouse drag (no native scroll) steps.
  const onPointerDown = (e: PointerEvent) => {
    target.current = null;
    if (e.pointerType !== 'mouse') return;
    swipeStart.current = { x: e.clientX, y: e.clientY };
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {
      // Not every environment supports capture; the swipe still works inside the card.
    }
  };
  const onPointerUp = (e: PointerEvent) => {
    const start = swipeStart.current;
    swipeStart.current = null;
    if (!start) return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    if (Math.abs(dx) >= SWIPE_DISTANCE && Math.abs(dx) > Math.abs(dy))
      goTo(index + (dx < 0 ? 1 : -1));
  };

  const refusePhotos = useCallback(() => {
    setPickerRefused(true);
    setPhoto(null);
    onPhotoAccessChange?.('refused');
  }, [onPhotoAccessChange]);

  // React does not wire the file input's non-bubbling `cancel` event, so listen to it directly.
  useEffect(() => {
    const input = fileRef.current;
    if (!input) return;
    const onCancel = () => {
      if (!photo) setPhotoCancelled(true);
    };
    input.addEventListener('cancel', onCancel);
    return () => input.removeEventListener('cancel', onCancel);
  }, [photoAllowed, photo]);

  const onPhotoChosen = async (file: File | undefined) => {
    if (!file) return;
    try {
      const bitmap = await decodePhoto(file);
      setPhoto(bitmap);
      setPhotoError(false);
      setPhotoCancelled(false);
    } catch {
      setPhotoError(true);
    }
  };

  /** The card on screen, finished: a draw-in still playing is ended first. */
  const finishedCard = async (): Promise<HTMLCanvasElement | null> => {
    stopIntro.current?.();
    await jobs.current[layout];
    return canvases.current[index] ?? null;
  };

  const onSaveClick = async () => {
    if (layoutLocked) {
      openPaywall('share-layouts');
      return;
    }
    setSaving(true);
    setNotice(null);
    try {
      const canvas = await finishedCard();
      if (!canvas) throw new Error('No card');
      // The card is already the full 1080 x 1920 image: export it as it is.
      const { canvasToBlob } = await loadRenderer();
      const blob = await canvasToBlob(canvas);
      await save(blob, fileName);
      trackShareSent(style);
      setNotice({ kind: 'saved', text: t.saved });
    } catch {
      setNotice({ kind: 'error', text: t.saveFailed });
    } finally {
      setSaving(false);
    }
  };

  const onShareClick = async () => {
    if (layoutLocked) {
      openPaywall('share-layouts');
      return;
    }
    if (!share) return;
    setSharing(true);
    setNotice(null);
    try {
      const canvas = await finishedCard();
      if (!canvas) throw new Error('No card');
      const { buildShareImage } = await loadShareImage();
      const image = await buildShareImage({ card: canvas, fileName });
      await share.shareSheet(image, t.shareTitle);
      trackShareSent(style);
    } catch {
      setNotice({ kind: 'error', text: t.shareFailed });
    } finally {
      setSharing(false);
    }
  };

  return (
    <section aria-label={label ?? t.label} className="flex w-full flex-col gap-space-3">
      <div className="relative mx-auto w-full max-w-[calc(min(60svh,640px)*9/16)]">
        {/* A discrete slider: swipes, arrow keys and the dots move between the layouts. */}
        <div
          ref={slider}
          role="slider"
          tabIndex={0}
          aria-label={t.preview}
          aria-describedby={descriptionId}
          aria-valuemin={1}
          aria-valuemax={CARD_LAYOUTS.length}
          aria-valuenow={index + 1}
          aria-valuetext={t.layoutAnnounce(layoutName, index + 1, CARD_LAYOUTS.length)}
          data-testid="share-preview"
          data-layout={layout}
          data-style={style}
          data-drawing={drawing}
          data-motion={entering ? 'entering' : 'settled'}
          onKeyDown={onKeyDown}
          onScroll={onScroll}
          onScrollEnd={() => (target.current = null)}
          onPointerDown={onPointerDown}
          onPointerUp={onPointerUp}
          onPointerCancel={() => (swipeStart.current = null)}
          className={cx(
            'flex snap-x snap-mandatory overflow-x-auto overscroll-x-contain rounded-lg select-none',
            '[scrollbar-width:none] [&::-webkit-scrollbar]:hidden',
            'outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid focus-visible:outline-accent',
          )}
        >
          {CARD_LAYOUTS.map((l, i) => (
            <div
              key={l}
              aria-hidden={i !== index || undefined}
              className="w-full shrink-0 snap-center snap-always"
            >
              <canvas
                ref={(el) => {
                  canvases.current[i] = el;
                }}
                width={1080}
                height={1920}
                data-layout={l}
                className="block aspect-[9/16] w-full bg-[var(--ol-share-bg)]"
              />
            </div>
          ))}
        </div>

        {cardOverlay && <div className="absolute top-space-2 right-space-2">{cardOverlay}</div>}

        {photoAllowed && (
          <div className="absolute inset-x-0 bottom-space-3 flex justify-center gap-space-2 px-space-3">
            <AriaButton
              onPress={() =>
                photoLocked ? openPaywall('share-layouts') : fileRef.current?.click()
              }
              // Locked: it opens the paywall, so its name says so.
              aria-label={
                photoLocked
                  ? unlockStrings.chipAriaName(photo ? t.changePhoto : t.addPhoto)
                  : undefined
              }
              className={cx(onCardPill, 'px-space-3', onCardFocusRing)}
            >
              <Camera aria-hidden="true" size={20} weight="bold" />
              {photo ? t.changePhoto : t.addPhoto}
            </AriaButton>
            {photoLocked && <LockChip feature="share-layouts" />}
            {photo && (
              <AriaButton
                aria-label={t.removePhoto}
                onPress={() => setPhoto(null)}
                className={cx(onCardPill, 'w-chip', onCardFocusRing)}
              >
                <X aria-hidden="true" size={20} weight="bold" />
              </AriaButton>
            )}
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              hidden
              aria-label={t.addPhoto}
              data-testid="photo-input"
              onChange={(e) => {
                void onPhotoChosen(e.target.files?.[0]);
                e.target.value = '';
              }}
              onError={() => {
                if (!photo) refusePhotos();
              }}
            />
          </div>
        )}
      </div>
      <p id={descriptionId} className="sr-only">
        {t.previewAlt(layoutName, summary)}
      </p>

      <div role="group" aria-label={t.layoutsLabel} className="-my-space-2 flex justify-center">
        {CARD_LAYOUTS.map((l, i) => (
          <button
            key={l}
            type="button"
            aria-label={t.showLayout(t.layouts[l])}
            aria-current={i === index ? 'true' : undefined}
            data-testid="layout-dot"
            onClick={() => goTo(i)}
            className={cx(
              'ol-press flex size-touch cursor-pointer items-center justify-center rounded-pill bg-transparent',
              focusRing,
            )}
          >
            <span
              aria-hidden="true"
              className={cx(
                'h-space-2 rounded-pill',
                '[transition:width_var(--ol-spring-glide),background-color_var(--ol-dur-instant)_var(--ol-ease-out)]',
                'motion-reduce:[transition:none]',
                i === index ? 'w-space-4 bg-primary' : 'w-space-2 bg-border-strong',
              )}
            />
          </button>
        ))}
      </div>

      {layoutLocked && (
        <div className="flex justify-center">
          <LockChip feature="share-layouts" />
        </div>
      )}

      {!photoAllowed && (
        <p className="text-center font-body text-small text-text-muted">{t.photoRefused}</p>
      )}
      {/* Always mounted: the line is written into it, so it is spoken when it arrives. */}
      <p role="status" className="sr-only" data-testid="share-live-photo">
        {photoAllowed ? '' : t.photoRefused}
      </p>
      {photoAllowed && photoError && (
        <p role="alert" className="text-center font-body text-small text-error">
          {t.photoFailed}
        </p>
      )}
      {photoAllowed && photoCancelled && !photo && !photoError && (
        <p role="status" className="text-center font-body text-small text-text-muted">
          {t.photoCancelled}
        </p>
      )}

      {children}

      <div className="flex flex-col gap-space-2">
        {share && (
          <Button
            onPress={() => void onShareClick()}
            isLoading={sharing}
            isDisabled={saving}
            aria-label={layoutLocked ? unlockStrings.chipAriaName(t.share) : undefined}
          >
            <ShareFat aria-hidden="true" size={20} weight="bold" />
            {t.share}
          </Button>
        )}
        <Button
          variant={share ? 'secondary' : 'primary'}
          onPress={() => void onSaveClick()}
          isLoading={saving}
          isDisabled={sharing}
          aria-label={layoutLocked ? unlockStrings.chipAriaName(t.saveImage) : undefined}
        >
          <DownloadSimple aria-hidden="true" size={20} weight="bold" />
          {t.saveImage}
        </Button>
      </div>
      <p
        role="status"
        aria-live="polite"
        className={cx(
          'min-h-5 text-center font-body text-small',
          notice?.kind === 'error' ? 'text-error' : 'text-success',
        )}
      >
        {notice?.text}
      </p>
    </section>
  );
}

export default ShareComposer;
