// The share composer (T17, SPEC F7): swipe between the three layouts, switch
// between the graphic and photo styles, pick a photo, save the image.
// With a `share` provider (T18) it also offers "Share to Stories": Instagram's
// story editor on Android, the share sheet or a download on the web.
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import type { ShareProvider } from '../../lib/platform/types';
import { Button } from '../../ui/Button';
import { Chip, ChipGroup } from '../../ui/Chip';
import { Segmented } from '../../ui/Segmented';
import { cardText, describeCard, localDateStamp } from './cardText';
import { decodePhoto } from './decodePhoto';
import { downloadBlob } from './downloadBlob';
import { shareStrings } from './shareStrings';
import { trackShareSent } from '../../lib/telemetry';
import {
  CARD_LAYOUTS,
  type CardLayout,
  type CardStyle,
  type ShareCardData,
  type Units,
} from './shareTypes';

export interface ShareComposerProps {
  data: ShareCardData;
  units?: Units;
  /**
   * Who owns this: the screen that mounts the composer (T15's summary, and
   * T18's native layer on Android), because only it can ask the OS. Pass
   * `refused` when the photo library or camera permission was denied and only
   * the graphic style is offered. The composer also turns itself to the
   * refused path (and calls `onPhotoAccessChange`) when the photo picker is
   * closed or errors before any photo was chosen, which is how a denied
   * permission looks from a web view.
   */
  photoAccess?: 'available' | 'refused';
  onPhotoAccessChange?: (access: 'refused') => void;
  /**
   * Receives the PNG for "Save image". The default is `share.saveImage` when
   * there is a `share` provider, otherwise a download.
   */
  onSave?: (blob: Blob, fileName: string) => void | Promise<void>;
  /** The platform's share delivery (T18). Without one there is no "Share to Stories". */
  share?: ShareProvider;
  /** Time zone for the date on the card and the file name (tests pin this). */
  timeZone?: string;
  /** Metres trimmed off each end of the route (default 200, see renderCard). */
  privacyTrimMeters?: number;
  initialLayout?: CardLayout;
  /** Accessible name of the region; give each composer on a page its own. */
  label?: string;
}

const SWIPE_DISTANCE = 48;

/** The renderer is a lazy chunk: fetched once, on first use, so the shell stays small. */
let renderer: Promise<typeof import('./renderCard')> | undefined;
const loadRenderer = () => (renderer ??= import('./renderCard'));
let shareImage: Promise<typeof import('./shareImage')> | undefined;
const loadShareImage = () => (shareImage ??= import('./shareImage'));

type Notice = { kind: 'saved' | 'error'; text: string } | null;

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
}: ShareComposerProps) {
  const t = shareStrings.composer;
  const [layout, setLayout] = useState<CardLayout>(initialLayout);
  const [style, setStyle] = useState<CardStyle>('graphic');
  const [photo, setPhoto] = useState<ImageBitmap | null>(null);
  const [photoError, setPhotoError] = useState(false);
  const [pickerRefused, setPickerRefused] = useState(false);
  const [drawing, setDrawing] = useState(true);
  const [saving, setSaving] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const swipeStart = useRef<{ x: number; y: number } | null>(null);
  const descriptionId = useId();

  const photoAllowed = photoAccess === 'available' && !pickerRefused;
  const effectiveStyle: CardStyle = photoAllowed ? style : 'graphic';
  const index = CARD_LAYOUTS.indexOf(layout);
  const layoutName = t.layouts[layout];
  const summary = describeCard(cardText(data, units, timeZone));
  const fileName = `offlead-walk-${localDateStamp(data.startedAt, timeZone)}.png`;
  const save =
    onSave ??
    (share
      ? (png: Blob, name: string) => share.saveImage({ png, fileName: name }, name)
      : downloadBlob);

  // Fetch the share chunk early: the Web Share API needs the tap's activation,
  // which runs out a few seconds after the tap.
  useEffect(() => {
    if (share) void loadShareImage().catch(() => undefined);
  }, [share]);

  // Draw the preview. The renderer is a lazy chunk, so the shell stays small.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let cancelled = false;
    setDrawing(true);
    loadRenderer()
      .then((m) => {
        return m.renderCard(data, {
          layout,
          style: effectiveStyle,
          units,
          photo,
          canvas,
          timeZone,
          privacyTrimMeters,
        });
      })
      .then(() => {
        if (!cancelled) setDrawing(false);
      })
      .catch(() => {
        if (!cancelled) {
          setDrawing(false);
          setNotice({ kind: 'error', text: t.drawFailed });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [data, layout, effectiveStyle, units, photo, timeZone, privacyTrimMeters, t.drawFailed]);

  // Free the decoded photo when it is replaced or the composer closes.
  useEffect(() => () => photo?.close(), [photo]);

  const step = useCallback((delta: number) => {
    setLayout((current) => {
      const next = CARD_LAYOUTS.indexOf(current) + delta;
      return CARD_LAYOUTS[Math.min(CARD_LAYOUTS.length - 1, Math.max(0, next))] ?? current;
    });
  }, []);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') step(1);
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') step(-1);
    else if (e.key === 'Home') setLayout(CARD_LAYOUTS[0]);
    else if (e.key === 'End') setLayout(CARD_LAYOUTS[CARD_LAYOUTS.length - 1] ?? 'route');
    else return;
    e.preventDefault();
  };

  const onPointerDown = (e: PointerEvent) => {
    swipeStart.current = { x: e.clientX, y: e.clientY };
    try {
      // Keep the gesture if the finger leaves the card mid-swipe.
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
    if (Math.abs(dx) >= SWIPE_DISTANCE && Math.abs(dx) > Math.abs(dy)) step(dx < 0 ? 1 : -1);
  };

  const refusePhotos = useCallback(() => {
    setPickerRefused(true);
    setStyle('graphic');
    onPhotoAccessChange?.('refused');
  }, [onPhotoAccessChange]);

  // Closing the picker with nothing chosen, or the picker failing, is how a
  // refused permission looks from a web view. React does not wire the file
  // input's non-bubbling `cancel` event, so listen to it directly.
  useEffect(() => {
    const input = fileRef.current;
    if (!input || photo) return;
    input.addEventListener('cancel', refusePhotos);
    return () => input.removeEventListener('cancel', refusePhotos);
  }, [photoAllowed, photo, refusePhotos]);

  const onPhotoChosen = async (file: File | undefined) => {
    if (!file) return;
    try {
      const bitmap = await decodePhoto(file);
      setPhoto(bitmap);
      setPhotoError(false);
    } catch {
      setPhotoError(true);
    }
  };

  const needsPhoto = effectiveStyle === 'photo' && !photo;

  const onSaveClick = async () => {
    const canvas = canvasRef.current;
    if (!canvas || needsPhoto) return;
    setSaving(true);
    setNotice(null);
    try {
      // The preview is already the full 1080 x 1920 card: export it as it is.
      const { canvasToBlob } = await loadRenderer();
      const blob = await canvasToBlob(canvas);
      await save(blob, fileName);
      trackShareSent(effectiveStyle);
      setNotice({ kind: 'saved', text: t.saved });
    } catch {
      setNotice({ kind: 'error', text: t.saveFailed });
    } finally {
      setSaving(false);
    }
  };

  const onShareClick = async () => {
    const canvas = canvasRef.current;
    if (!canvas || !share || needsPhoto) return;
    setSharing(true);
    setNotice(null);
    try {
      const [stories, { buildShareImage }] = await Promise.all([
        share.canShareToStories(),
        loadShareImage(),
      ]);
      const image = await buildShareImage({
        card: canvas,
        data,
        fileName,
        stories,
        photo: effectiveStyle === 'photo' ? photo : null,
        units,
        timeZone,
        privacyTrimMeters,
      });
      await share.shareToStories(image);
      trackShareSent(effectiveStyle);
    } catch {
      setNotice({ kind: 'error', text: t.shareFailed });
    } finally {
      setSharing(false);
    }
  };

  return (
    <section
      aria-label={label ?? t.label}
      className="mx-auto flex w-full max-w-[420px] flex-col gap-space-4"
    >
      {/* A discrete slider: arrow keys and swipes move between the layouts. */}
      <div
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
        data-style={effectiveStyle}
        data-drawing={drawing}
        onKeyDown={onKeyDown}
        onPointerDown={onPointerDown}
        onPointerUp={onPointerUp}
        onPointerCancel={() => (swipeStart.current = null)}
        className="mx-auto w-full max-w-[min(100%,calc(60vh*9/16))] touch-pan-y select-none rounded-lg outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid focus-visible:outline-accent"
      >
        <canvas
          ref={canvasRef}
          width={1080}
          height={1920}
          className="block aspect-[9/16] w-full rounded-lg bg-surface"
        />
      </div>
      <p id={descriptionId} className="sr-only">
        {t.previewAlt(layoutName, summary)}
      </p>

      <ChipGroup
        aria-label={t.layoutsLabel}
        selectedKeys={[layout]}
        onSelectionChange={(keys) => {
          const next = [...keys][0];
          if (next) setLayout(String(next) as CardLayout);
        }}
        className="justify-center"
      >
        {CARD_LAYOUTS.map((key) => (
          <Chip key={key} id={key}>
            {t.layouts[key]}
          </Chip>
        ))}
      </ChipGroup>

      {photoAllowed ? (
        <div className="flex flex-col items-center gap-space-3">
          <Segmented
            aria-label={t.styleLabel}
            value={style}
            onChange={(v) => setStyle(v as CardStyle)}
            options={[
              { value: 'graphic', label: t.graphic },
              { value: 'photo', label: t.photo },
            ]}
          />
          {style === 'photo' && (
            <Button variant="secondary" onPress={() => fileRef.current?.click()}>
              {photo ? t.changePhoto : t.choosePhoto}
            </Button>
          )}
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            hidden
            aria-label={t.choosePhoto}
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
      ) : (
        <p role="status" className="text-center font-body text-body text-text-muted">
          {t.photoRefused}
        </p>
      )}

      {photoAllowed && photoError && (
        <p role="alert" className="text-center font-body text-small text-error">
          {t.photoFailed}
        </p>
      )}
      {photoAllowed && needsPhoto && !photoError && (
        <p className="text-center font-body text-small text-text-muted">{t.photoNeeded}</p>
      )}

      {share && (
        <Button
          onPress={() => void onShareClick()}
          isLoading={sharing}
          isDisabled={needsPhoto || saving || (drawing && !sharing)}
        >
          {t.shareToStories}
        </Button>
      )}
      <Button
        variant={share ? 'secondary' : 'primary'}
        onPress={() => void onSaveClick()}
        isLoading={saving}
        isDisabled={needsPhoto || sharing || (drawing && !saving)}
      >
        {t.saveImage}
      </Button>
      <p
        role="status"
        aria-live="polite"
        className={
          notice?.kind === 'error'
            ? 'min-h-5 text-center font-body text-small text-error'
            : 'min-h-5 text-center font-body text-small text-success'
        }
      >
        {notice?.text}
      </p>
    </section>
  );
}

export default ShareComposer;
