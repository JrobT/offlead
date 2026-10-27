// The share composer (T17, SPEC F7): swipe between the three layouts, switch
// between the graphic and photo styles, pick a photo, save the image.
// Native sharing (Instagram Stories, the system sheet) arrives in T18; for now
// "Save image" downloads the PNG, which is also the web behaviour.
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import { Button } from '../../ui/Button';
import { Chip, ChipGroup } from '../../ui/Chip';
import { Segmented } from '../../ui/Segmented';
import { downloadBlob } from './downloadBlob';
import { shareStrings } from './shareStrings';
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
   * `refused` when the photo library or camera permission was denied: only
   * the graphic style is then offered.
   */
  photoAccess?: 'available' | 'refused';
  /** Receives the PNG. The default downloads it; T18 swaps in native sharing. */
  onSave?: (blob: Blob, fileName: string) => void | Promise<void>;
  /** Time zone for the date on the card (tests pin this). */
  timeZone?: string;
  initialLayout?: CardLayout;
  /** Accessible name of the region; give each composer on a page its own. */
  label?: string;
}

const SWIPE_DISTANCE = 48;

function fileNameFor(startedAt: number): string {
  const day = new Date(startedAt).toISOString().slice(0, 10);
  return `offlead-walk-${day}.png`;
}

async function decodePhoto(file: File): Promise<ImageBitmap> {
  // 'from-image' honours the photo's EXIF rotation. The EXIF itself (location
  // included) never reaches the card: only pixels are drawn.
  return createImageBitmap(file, { imageOrientation: 'from-image' });
}

type Notice = { kind: 'saved' | 'error'; text: string } | null;

export function ShareComposer({
  data,
  units = 'km',
  photoAccess = 'available',
  onSave = downloadBlob,
  timeZone,
  initialLayout = 'route',
  label,
}: ShareComposerProps) {
  const t = shareStrings.composer;
  const [layout, setLayout] = useState<CardLayout>(initialLayout);
  const [style, setStyle] = useState<CardStyle>('graphic');
  const [photo, setPhoto] = useState<ImageBitmap | null>(null);
  const [photoError, setPhotoError] = useState(false);
  const [drawing, setDrawing] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const swipeStart = useRef<{ x: number; y: number } | null>(null);

  const photoAllowed = photoAccess === 'available';
  const effectiveStyle: CardStyle = photoAllowed ? style : 'graphic';
  const index = CARD_LAYOUTS.indexOf(layout);
  const layoutName = t.layouts[layout];

  // Draw the preview. The renderer is a lazy chunk, so the shell stays small.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let cancelled = false;
    setDrawing(true);
    import('./renderCard')
      .then((m) =>
        m.renderCard(data, { layout, style: effectiveStyle, units, photo, canvas, timeZone }),
      )
      .then(() => {
        if (!cancelled) setDrawing(false);
      })
      .catch(() => {
        if (!cancelled) {
          setDrawing(false);
          setNotice({ kind: 'error', text: t.saveFailed });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [data, layout, effectiveStyle, units, photo, timeZone, t.saveFailed]);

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
  };
  const onPointerUp = (e: PointerEvent) => {
    const start = swipeStart.current;
    swipeStart.current = null;
    if (!start) return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    if (Math.abs(dx) >= SWIPE_DISTANCE && Math.abs(dx) > Math.abs(dy)) step(dx < 0 ? 1 : -1);
  };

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

  const onSaveClick = async () => {
    setSaving(true);
    setNotice(null);
    try {
      const { renderCard, canvasToBlob } = await import('./renderCard');
      const canvas = await renderCard(data, {
        layout,
        style: effectiveStyle,
        units,
        photo,
        timeZone,
      });
      await onSave(await canvasToBlob(canvas), fileNameFor(data.startedAt));
      setNotice({ kind: 'saved', text: t.saved });
    } catch {
      setNotice({ kind: 'error', text: t.saveFailed });
    } finally {
      setSaving(false);
    }
  };

  const needsPhoto = effectiveStyle === 'photo' && !photo;

  return (
    <section
      aria-label={label ?? t.label}
      className="mx-auto flex w-full max-w-[420px] flex-col gap-space-4"
    >
      {/* A discrete slider: arrow keys and swipes move between the layouts. */}
      <div
        role="slider"
        tabIndex={0}
        aria-label={t.carousel}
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

      <ChipGroup
        aria-label={t.carousel}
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

      <Button onPress={() => void onSaveClick()} isLoading={saving} isDisabled={drawing && !saving}>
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
