import { Capacitor } from '@capacitor/core';
import { Crosshair } from '@phosphor-icons/react/dist/csr/Crosshair';
import { Warning } from '@phosphor-icons/react/dist/csr/Warning';
import { X } from '@phosphor-icons/react/dist/csr/X';
import { formatDistance } from '@offlead/core';
import { useReducedMotion } from 'motion/react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ProgressBar } from 'react-aria-components';
import { Screen, useDocumentTitle } from '../../app/Screen';
import { geo } from '../../lib/platform/geo';
import { configuredDogData } from '../../lib/dogData/config';
import { WalkMap, type WalkMapHandle } from '../../lib/map';
import { useSettings } from '../../lib/settings';
import { Button } from '../../ui/Button';
import { cx, focusRing } from '../../ui/cx';
import { useMapSignals } from '../loops/useMapSignals';
import { ConfirmDialog } from './ConfirmDialog';
import { MapCredits } from '../loops/MapCredits';
import { nudgeVisible, OffRouteNudge } from './OffRouteNudge';
import { PowerNotice } from './PowerNotice';
import { useFollowCamera } from './useFollowCamera';
import { useNow, useRecorder, type RecordingPlan } from './useRecorder';
import { useWakeLock } from './useWakeLock';
import { useWayHome } from './useWayHome';
import { elapsedMs } from './draft';
import { WEAK_GPS_SEC } from './WalkRecorder';
import { formatElapsed, walkingStrings } from './walkingStrings';

const t = walkingStrings;
/** The recording notification (Android) is refreshed about this often while the app is visible. */
const NOTIFICATION_EVERY_MS = 15_000;
/** Ending before this much of the loop is walked asks first (SPEC F5). */
const CONFIRM_BELOW_SHARE = 0.5;
const isNative = Capacitor.isNativePlatform();

export interface ActiveWalkProps {
  plan: RecordingPlan;
  /** The walk is finished and saved: go to its summary. */
  onFinished: (walkId: string) => void;
  onBack: () => void;
}

/** The map, the numbers and the controls while a walk is recording. */
export function ActiveWalk({ plan, onFinished, onBack }: ActiveWalkProps) {
  const { recorder, view } = useRecorder(plan);
  const loop = plan.loop;
  const { settings } = useSettings();
  const units = settings?.units ?? 'km';
  const reduced = Boolean(useReducedMotion());
  const mapRef = useRef<WalkMapHandle>(null);
  const live = view.status === 'recording' || view.status === 'paused';
  const now = useNow(1000, live);
  const follow = useFollowCamera(mapRef, view.position, reduced);
  const signals = useMapSignals(mapRef, 0);
  const wayHome = useWayHome();
  const wakeLock = useWakeLock(live);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [noticeDismissed, setNoticeDismissed] = useState(false);
  useDocumentTitle(loop?.autoName ?? t.title);

  // -- the way home replaces the remaining loop --------------------------------------
  const wayHomeCoordinates =
    wayHome.wayHome.status === 'active' ? wayHome.wayHome.coordinates : null;
  useEffect(() => {
    if (wayHomeCoordinates) recorder.followWayHome(wayHomeCoordinates);
    else recorder.followLoop();
  }, [recorder, wayHomeCoordinates]);

  // -- ending ------------------------------------------------------------------------------
  const finish = useCallback(async () => {
    try {
      onFinished(await recorder.end());
    } catch {
      // The recorder says what went wrong (`view.failure`); the screen offers to try again.
    }
  }, [recorder, onFinished]);

  useEffect(() => {
    if (view.autoEnd && view.status === 'recording') void finish();
  }, [view.autoEnd, view.status, finish]);

  function pressEnd() {
    if (view.progress && view.progress.share < CONFIRM_BELOW_SHARE) setConfirmEnd(true);
    else void finish();
  }

  // -- time, distance and the notification -----------------------------------------------------
  const elapsed = live ? elapsedMs(view.startedAt, view.pauses, now) : 0;
  const distanceText = formatDistance(view.distanceM, units);
  const paused = view.status === 'paused';
  const latest = useRef({
    elapsed,
    distanceText,
    paused,
    startedAt: view.startedAt,
    pauses: view.pauses,
  });
  useEffect(() => {
    latest.current = {
      elapsed,
      distanceText,
      paused,
      startedAt: view.startedAt,
      pauses: view.pauses,
    };
  });
  useEffect(() => {
    if (!live) return;
    const send = () => {
      if (document.hidden) return;
      const { elapsed: ms, distanceText: d, paused, startedAt, pauses } = latest.current;
      if (paused) {
        // Nothing moves while paused: plain text.
        void geo
          .updateNotification(t.notification.title, t.notification.paused(formatElapsed(ms), d))
          .catch(() => {});
        return;
      }
      // Templates the Android service fills in itself, so the notification stays
      // current with the screen off; `{time}` leaves out the time spent paused.
      const now = Date.now();
      const pausedMs = now - startedAt - elapsedMs(startedAt, pauses, now);
      const text = t.notification.text('{time}', units === 'mi' ? '{distance_mi}' : '{distance}');
      void geo.updateNotification(t.notification.title, text, pausedMs).catch(() => {});
    };
    send();
    const id = setInterval(send, NOTIFICATION_EVERY_MS);
    return () => clearInterval(id);
  }, [live, paused, units]);

  // -- what to show -----------------------------------------------------------------------------
  const percent = view.progress ? Math.round(view.progress.share * 100) : 0;
  const silent = live && now - view.lastFixAt > WEAK_GPS_SEC * 1000;
  const weak = view.status === 'recording' && (view.weakGps || silent);
  const showNotice = !isNative && live && !noticeDismissed;

  if (view.failure && view.status === 'idle') {
    const copy =
      view.failure === 'denied' ? t.denied : view.failure === 'storage' ? t.storage : t.unavailable;
    return (
      <main
        data-testid="walking-failed"
        data-failure={view.failure}
        className="min-h-dvh bg-bg text-text"
      >
        <Screen insetTop className="flex flex-col gap-space-3">
          <h1 className="m-0 font-display text-display-l font-black">{copy.title}</h1>
          <p className="m-0 text-body">{copy.body}</p>
          <div className="flex flex-col gap-space-2">
            <Button onPress={() => void recorder.retry()}>{t.denied.retry}</Button>
            <Button variant="secondary" onPress={onBack}>
              {t.denied.back}
            </Button>
          </div>
        </Screen>
      </main>
    );
  }

  const routeLine = view.wayHomeLine ?? view.routeLine;
  const walked = view.wayHomeLine ? null : (view.progress?.share ?? null);

  return (
    <main
      data-testid="walking-screen"
      data-loop-id={loop?.id ?? ''}
      data-walk-id={view.walkId ?? ''}
      data-status={view.status}
      data-weak-gps={weak ? 'true' : 'false'}
      data-fix-count={view.fixCount}
      data-saved-count={view.savedCount}
      data-distance-m={Math.round(view.distanceM)}
      data-progress={view.progress ? view.progress.share.toFixed(3) : ''}
      data-progress-phase={view.progress?.phase ?? ''}
      data-reversed={view.progress?.reversed ? 'true' : 'false'}
      data-way-home={view.wayHomeLine ? 'true' : 'false'}
      data-following={follow.following ? 'true' : 'false'}
      data-map-moves={signals.moves}
      data-map-moving={signals.moving ? 'true' : 'false'}
      data-map-idle={signals.idle ? 'true' : 'false'}
      className="relative flex h-dvh flex-col overflow-hidden bg-bg text-text"
    >
      {/* On a phone the map's own credit line is hidden (at large text it covered the walk) and
          the credits are the "i" at the bottom left, opposite "Centre on me". */}
      <div className="relative min-h-0 flex-1 max-md:[&_[data-testid=map-credits]]:hidden">
        <WalkMap
          ref={mapRef}
          className="size-full"
          aria-label={t.mapLabel}
          route={routeLine}
          pinsUrl={configuredDogData()?.pins ?? null}
          walked={walked}
          track={view.walkedLine}
          position={view.position}
          animateRoute={false}
          fit={view.position === null}
          initialView={{
            center: [
              plan.kind === 'start' ? plan.start.lng : (loop?.start.lng ?? -0.15),
              plan.kind === 'start' ? plan.start.lat : (loop?.start.lat ?? 51.5),
            ],
            zoom: 15,
          }}
        />

        <div className="pointer-events-none absolute inset-x-0 top-0 z-20 flex flex-col gap-space-2 pt-[calc(var(--ol-inset-top)+var(--ol-space-3))] pr-[max(var(--ol-space-3),var(--ol-inset-right))] pl-[max(var(--ol-space-3),var(--ol-inset-left))] [&>*]:pointer-events-auto">
          {weak && (
            <Banner
              testId="gps-weak"
              tone="warning"
              icon={<Warning size={20} weight="fill" aria-hidden />}
            >
              {t.gpsWeak}
            </Banner>
          )}
          {view.locationLost && (
            <Banner
              testId="location-lost"
              tone="error"
              role="alert"
              icon={<Warning size={20} weight="fill" aria-hidden />}
            >
              <strong className="font-semibold">{t.locationLost.title}.</strong>{' '}
              {t.locationLost.body}
            </Banner>
          )}
          {showNotice && (
            <Banner testId="screen-on-notice" onDismiss={() => setNoticeDismissed(true)}>
              <strong className="font-semibold">{t.screenOn.title}.</strong>{' '}
              {wakeLock === 'held' ? t.screenOn.body : t.screenOn.unsupported}
            </Banner>
          )}
          {/* One card over the map at a time (at large text two covered it): finding the
              way back matters more than the power warning, which returns afterwards. */}
          {!nudgeVisible({
            update: view.offRoute,
            offerWayHome: view.offerWayHome,
            wayHome: wayHome.wayHome,
          }) && <PowerNotice />}
          <OffRouteNudge
            update={view.offRoute}
            offerWayHome={view.offerWayHome}
            wayHome={wayHome.wayHome}
            onFindWayHome={() => {
              const here = view.position;
              const home = recorder.startPoint ?? loop?.start;
              if (here && home) wayHome.find({ lat: here[1], lng: here[0] }, home);
            }}
            onDismiss={() => {
              recorder.dismissOffer();
              wayHome.reset();
            }}
          />
        </div>

        <MapCredits
          placement="above"
          className="absolute bottom-space-6 left-[max(var(--ol-space-3),var(--ol-inset-left))] z-20 md:hidden"
        />
        {!follow.following && (
          <button
            type="button"
            data-testid="recentre"
            onClick={follow.recentre}
            aria-label={t.recentre}
            className={cx(
              'absolute right-[max(var(--ol-space-3),var(--ol-inset-right))] bottom-space-6 z-20',
              'flex size-touch cursor-pointer items-center justify-center rounded-pill bg-bg text-text',
              'hover:bg-surface active:scale-95 motion-reduce:transition-none',
              focusRing,
            )}
          >
            <Crosshair size={24} weight="regular" aria-hidden />
          </button>
        )}
      </div>

      <section
        aria-label={t.controlsLabel}
        data-testid="walk-panel"
        className="relative z-10 rounded-t-lg bg-bg pt-space-3 pb-[max(var(--ol-space-3),var(--ol-inset-bottom))] pr-[max(var(--ol-space-3),var(--ol-inset-right))] pl-[max(var(--ol-space-3),var(--ol-inset-left))] shadow-sheet"
      >
        <div className="mx-auto flex w-full max-w-[560px] flex-col gap-space-3">
          <h1
            className="m-0 truncate font-body text-small font-semibold text-text-muted"
            data-testid="walk-title"
          >
            {loop?.autoName ?? t.loopFallback}
          </h1>

          {view.progress && (
            <div className="flex flex-col gap-space-1">
              <ProgressBar
                value={percent}
                aria-label={t.progress}
                aria-valuetext={t.progressValue(percent)}
              >
                {({ percentage }) => (
                  <div
                    className="h-space-2 overflow-hidden rounded-pill bg-primary-soft"
                    data-testid="walk-progress"
                  >
                    <div
                      className="h-full rounded-pill bg-route transition-[width] duration-300 ease-out motion-reduce:transition-none"
                      style={{ width: `${percentage}%` }}
                    />
                  </div>
                )}
              </ProgressBar>
              <p className="m-0 flex flex-wrap justify-between gap-x-space-2 text-small text-text-muted">
                <span data-testid="walk-progress-text">
                  {view.progress.phase === 'locating'
                    ? t.progressUnknown
                    : t.progressValue(percent)}
                </span>
                {view.progress.reversed && <span>{t.progressReversed}</span>}
              </p>
            </div>
          )}

          <dl className="m-0 flex flex-wrap items-end justify-between gap-x-space-4 gap-y-space-1">
            <div className="min-w-0">
              <dt className="text-small text-text-muted">{t.elapsed}</dt>
              <dd
                data-testid="walk-elapsed"
                className="m-0 font-display text-display-l font-black tabular-nums"
              >
                {formatElapsed(elapsed)}
              </dd>
            </div>
            <div className="min-w-0 text-right">
              <dt className="text-small text-text-muted">{t.distance}</dt>
              <dd
                data-testid="walk-distance"
                className="m-0 font-display text-display-l font-black tabular-nums"
              >
                {distanceText}
              </dd>
            </div>
          </dl>

          <p
            role="status"
            data-testid="walk-status"
            className="m-0 min-h-[1.25rem] text-small text-text-muted empty:-mt-space-3 empty:min-h-0"
          >
            {view.status === 'paused' && !view.locationLost
              ? t.paused
              : view.fixCount === 0 && view.status === 'recording'
                ? t.waitingForGps
                : ''}
          </p>

          {view.failure === 'save' ? (
            <div role="alert" className="flex flex-col gap-space-2" data-testid="save-failed">
              <p className="m-0 text-body">
                <strong className="font-semibold">{t.saveFailed.title}.</strong> {t.saveFailed.body}
              </p>
              <Button onPress={() => void recorder.retry()}>{t.saveFailed.retry}</Button>
            </div>
          ) : (
            <div className="flex gap-space-2">
              {view.status === 'paused' ? (
                <Button className="min-w-0 flex-1" onPress={() => void recorder.resumeFromPause()}>
                  {t.resume}
                </Button>
              ) : (
                <Button
                  className="min-w-0 flex-1"
                  onPress={() => recorder.pause()}
                  isDisabled={view.status !== 'recording'}
                >
                  {t.pause}
                </Button>
              )}
              <Button
                variant="secondary"
                className="min-w-0 flex-1"
                onPress={pressEnd}
                isDisabled={!live}
              >
                {t.end}
              </Button>
            </div>
          )}
        </div>
      </section>

      <ConfirmDialog
        isOpen={confirmEnd}
        onOpenChange={setConfirmEnd}
        title={t.confirmEnd.title}
        body={t.confirmEnd.body(percent)}
        keepLabel={t.confirmEnd.keep}
        confirmLabel={t.confirmEnd.end}
        onConfirm={() => void finish()}
      />
    </main>
  );
}

function Banner({
  children,
  icon,
  tone = 'neutral',
  role = 'status',
  testId,
  onDismiss,
}: {
  children: ReactNode;
  icon?: ReactNode;
  tone?: 'neutral' | 'warning' | 'error';
  role?: 'status' | 'alert';
  testId: string;
  onDismiss?: () => void;
}) {
  return (
    <div
      role={role}
      data-testid={testId}
      className="flex items-start gap-space-2 rounded-md border border-border-subtle bg-bg px-space-3 py-space-2 text-small text-text shadow-sheet"
    >
      {icon && (
        <span
          className={tone === 'error' ? 'text-error' : tone === 'warning' ? 'text-warning' : ''}
        >
          {icon}
        </span>
      )}
      <p className="m-0 min-w-0 flex-1">{children}</p>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label={t.dismiss}
          className={cx(
            '-m-space-2 flex size-touch shrink-0 cursor-pointer items-center justify-center rounded-pill',
            focusRing,
          )}
        >
          <X size={20} weight="regular" aria-hidden />
        </button>
      )}
    </div>
  );
}
