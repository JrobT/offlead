import { Capacitor } from '@capacitor/core';
import { Crosshair } from '@phosphor-icons/react/dist/csr/Crosshair';
import { Warning } from '@phosphor-icons/react/dist/csr/Warning';
import { X } from '@phosphor-icons/react/dist/csr/X';
import { distanceMeters, formatDistance, type Position } from '@offlead/core';
import { useReducedMotion } from 'motion/react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ProgressBar } from 'react-aria-components';
import { useDocumentTitle } from '../../app/Screen';
import { geo } from '../../lib/platform/geo';
import { configuredDogData } from '../../lib/dogData/config';
import { WalkMap, type WalkMapHandle } from '../../lib/map';
import { useSettings } from '../../lib/settings';
import { Button } from '../../ui/Button';
import { cx, focusRing } from '../../ui/cx';
import { useFocusRescue } from '../../ui/useFocusRescue';
import { useScrollable } from '../../ui/useScrollable';
import { useMapSignals } from '../loops/useMapSignals';
import { AddPlaceButton } from '../places/AddPlaceButton';
import { usePlaceTools } from '../places/usePlaceTools';
import { ConfirmDialog } from './ConfirmDialog';
import { MapZoom } from '../../lib/map/MapZoom';
import { MapCredits } from '../loops/MapCredits';
import { FixTheMapHelp } from './FixTheMap';
import { BinButton, BinNote } from './NearestBin';
import { useNearestBin } from './useNearestBin';
import { nudgeVisible, OffRouteNudge } from './OffRouteNudge';
import { shownOffRoute } from './offRouteShown';
import { offRouteStrings } from './offRouteStrings';
import { NoticeSlot } from './NoticeSlot';
import { PowerNotice } from './PowerNotice';
import { StartFailed } from './StartFailed';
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
/**
 * On a free walk, "Way home" shows once the walker is this far from where they began (m), and
 * goes again within `FREE_WAY_HOME_HIDE_M` (a hysteresis, so it doesn't flicker at the edge).
 * Closer than that they can see home, and the way would end the walk at once (it auto-ends
 * within 30 m of its end).
 */
const FREE_WAY_HOME_SHOW_M = 100;
const FREE_WAY_HOME_HIDE_M = 60;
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
  // Recording: the paywall never shows during a walk (DESIGN.md §11).
  const placeTools = usePlaceTools({ upsell: false });
  const wakeLock = useWakeLock(live);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [noticeDismissed, setNoticeDismissed] = useState(false);
  const [farFromStart, setFarFromStart] = useState(false);
  const [statsRef, statsScroll] = useScrollable<HTMLDivElement>();
  const [noticesRef, noticesScroll] = useScrollable<HTMLDivElement>();
  useDocumentTitle(loop?.autoName ?? t.title);
  // A notice's own button can take it away ("Dismiss", "Not now") or turn it into another ("Find
  // a way home" becomes the way home): focus goes to the card's heading, or to the walk's title,
  // rather than to the top of the page (WCAG 2.4.3; A1).
  useFocusRescue(
    () => document.querySelector('[data-testid=walk-notices]'),
    () =>
      document.querySelector<HTMLElement>('[data-testid=walk-notices] [data-focus-fallback]') ??
      document.querySelector<HTMLElement>('[data-testid=walk-title]'),
  );

  // -- the nearest bin, from the pins on the phone ----------------------------------------------
  // A line from the walker to it on the map (the map's dashed connector); if it is off the
  // screen, the camera lets go of the walker and frames both.
  const bin = useNearestBin(view.position, view.locationLost, (line) => {
    const map = mapRef.current?.map;
    if (!map) return;
    // In sight means clear of the notices along the top (their height changes with the text
    // size) and the controls along the bottom.
    const { x, y } = map.project(line[1]);
    const { clientWidth: w, clientHeight: h } = map.getContainer();
    const notices = document.querySelector('[data-testid=walk-notices]');
    const top = Math.max(
      72,
      notices
        ? notices.getBoundingClientRect().bottom - map.getContainer().getBoundingClientRect().top
        : 0,
    );
    // The notices scroll inside the map, so their box is never taller than the map itself.
    const clearTop = Math.min(top + 24, h / 3);
    if (x > 40 && x < w - 40 && y > clearTop && y < h - 70) return;
    follow.release();
    mapRef.current?.fitLine(line, {
      padding: { top: clearTop, bottom: 70, left: 40, right: 40 },
      maxZoom: 17.5,
    });
  });

  // -- the way home replaces the remaining loop --------------------------------------
  const wayHomeCoordinates =
    wayHome.wayHome.status === 'active' ? wayHome.wayHome.coordinates : null;
  useEffect(() => {
    if (wayHomeCoordinates) recorder.followWayHome(wayHomeCoordinates);
    else recorder.followLoop();
  }, [recorder, wayHomeCoordinates]);

  // -- where the walk began, and the way back to it ---------------------------------------
  // A free walk is always a resumed draft (a new walk starts from a loop): it began at its
  // saved start, or at its first fix.
  const firstFix = plan.kind === 'resume' ? plan.draft.track[0] : undefined;
  const begin = recorder.startPoint ?? loop?.start ?? firstFix ?? null;
  const home: Position | null = begin ? [begin.lng, begin.lat] : (view.routeLine?.[0] ?? null);
  const freeWalk = view.progress === null;
  const fromStartM = freeWalk && home && view.position ? distanceMeters(view.position, home) : 0;
  if (!farFromStart && fromStartM > FREE_WAY_HOME_SHOW_M) setFarFromStart(true);
  else if (farFromStart && fromStartM < FREE_WAY_HOME_HIDE_M) setFarFromStart(false);

  /** Works out the way home on the phone (decision 67) and shows it; nothing is sent anywhere. */
  function findWayHome() {
    const here = view.position;
    if (!here || !home) return;
    wayHome.find(
      { position: here, start: home, loop: view.routeLine, track: recorder.trackLine },
      settings ? { metresPerMinute: settings.metresPerMinute } : undefined,
    );
  }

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
  const elapsed = live ? elapsedMs(view.startedAt, view.pauses, now, view.clockOffsetMs) : 0;
  const distanceText = formatDistance(view.distanceM, units);
  const paused = view.status === 'paused';
  const latest = useRef({
    elapsed,
    distanceText,
    paused,
    startedAt: view.startedAt,
    pauses: view.pauses,
    clockOffsetMs: view.clockOffsetMs,
  });
  useEffect(() => {
    latest.current = {
      elapsed,
      distanceText,
      paused,
      startedAt: view.startedAt,
      pauses: view.pauses,
      clockOffsetMs: view.clockOffsetMs,
    };
  });
  useEffect(() => {
    if (!live) return;
    const send = () => {
      if (document.hidden) return;
      const {
        elapsed: ms,
        distanceText: d,
        paused,
        startedAt,
        pauses,
        clockOffsetMs,
      } = latest.current;
      if (paused) {
        // Nothing moves while paused: plain text.
        void geo
          .updateNotification(
            t.notification.title,
            t.notification.paused(formatElapsed(ms), d),
            undefined,
            true,
          )
          .catch(() => {});
        return;
      }
      // Templates the Android service fills in itself, so the notification stays
      // current with the screen off; `{time}` leaves out the time spent paused.
      const now = Date.now();
      const pausedMs = now - startedAt - elapsedMs(startedAt, pauses, now, clockOffsetMs);
      const text = t.notification.text('{time}', units === 'mi' ? '{distance_mi}' : '{distance}');
      void geo.updateNotification(t.notification.title, text, pausedMs, false).catch(() => {});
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

  if (view.failure && view.failure !== 'save' && view.status === 'idle') {
    return (
      <StartFailed failure={view.failure} onRetry={() => void recorder.retry()} onBack={onBack} />
    );
  }

  const routeLine = view.wayHomeLine ?? view.routeLine;
  const walked = view.wayHomeLine ? null : (view.progress?.share ?? null);
  const mapDescription = view.wayHomeLine
    ? t.mapDescriptionWayHome
    : loop
      ? t.mapDescription(formatDistance(loop.distanceM, units), percent)
      : undefined;
  const fixAt = view.position ?? home;
  const noticeText = wakeLock === 'held' ? t.screenOn.body : t.screenOn.unsupported;
  // Nothing is said about the loop on the way out to it or back from it (decision 67).
  const offRoute = shownOffRoute(view);
  const nudging = nudgeVisible({
    update: offRoute.update,
    offerWayHome: offRoute.offerWayHome,
    wayHome: wayHome.wayHome,
  });
  const showingWayHome = wayHome.wayHome.status === 'active';
  const freeWayHome = freeWalk && live && (farFromStart || showingWayHome);

  // The order of the page is the order of the focus and of a screen reader: the title (the one
  // h1), the controls, then the map. The map is on top on screen (`order-1`), but a keyboard
  // reaches Pause and End walk before it crosses the canvas and its credits (M6).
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
      data-homeward={offRoute.homeward ? 'true' : 'false'}
      data-following={follow.following ? 'true' : 'false'}
      data-map-moves={signals.moves}
      data-map-moving={signals.moving ? 'true' : 'false'}
      data-map-idle={signals.idle ? 'true' : 'false'}
      className="relative flex h-dvh flex-col overflow-hidden bg-bg text-text"
    >
      {/* Live regions that stay mounted, so a message written into one is spoken (a region that
          appears already full is often not). The weak-GPS and screen-on banners below are plain
          boxes; what they say is said from here, once each time they appear. */}
      <div role="status" className="sr-only" data-testid="walk-live-gps">
        {weak ? t.gpsWeak : ''}
      </div>
      <div role="status" className="sr-only" data-testid="walk-live-notice">
        {showNotice ? `${t.screenOn.title}. ${noticeText}` : ''}
      </div>

      <h1
        data-testid="walk-title"
        className="relative z-10 order-2 m-0 shrink-0 rounded-t-lg bg-bg pt-space-3 pr-[max(var(--ol-space-3),var(--ol-inset-right))] pl-[max(var(--ol-space-3),var(--ol-inset-left))] font-body text-small font-semibold break-words text-text-muted shadow-sheet"
      >
        <span className="mx-auto block w-full max-w-[560px]">
          {loop?.autoName ?? t.loopFallback}
        </span>
      </h1>

      <section
        aria-label={t.controlsLabel}
        data-testid="walk-panel"
        className="relative z-10 order-3 flex max-h-[55dvh] min-h-0 shrink-0 flex-col bg-bg pt-space-3 pb-[max(var(--ol-space-3),var(--ol-inset-bottom))] pr-[max(var(--ol-space-3),var(--ol-inset-right))] pl-[max(var(--ol-space-3),var(--ol-inset-left))]"
      >
        <div className="mx-auto flex min-h-0 w-full max-w-[560px] flex-1 flex-col gap-space-3">
          {/* The numbers scroll if the text is so large that they do not fit; the buttons below
              never do (B2). */}
          <div
            ref={statsRef}
            role={statsScroll ? 'group' : undefined}
            aria-label={statsScroll ? t.statsLabel : undefined}
            tabIndex={statsScroll ? 0 : undefined}
            className={cx(
              'flex min-h-0 flex-1 flex-col gap-space-3 overflow-y-auto overscroll-contain',
              statsScroll && 'rounded-md ' + focusRing,
            )}
          >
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

            <div>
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
                className="m-0 text-small text-text-muted not-empty:mt-space-3 not-empty:min-h-[1.25rem]"
              >
                {view.status === 'paused' && !view.locationLost
                  ? t.paused
                  : view.fixCount === 0 && view.status === 'recording'
                    ? t.waitingForGps
                    : ''}
              </p>
            </div>
            <BinNote bin={bin} units={units} />
          </div>

          {view.failure === 'save' ? (
            <div
              role="alert"
              className="flex shrink-0 flex-col gap-space-2"
              data-testid="save-failed"
            >
              <p className="m-0 text-body">
                <strong className="font-semibold">{t.saveFailed.title}.</strong> {t.saveFailed.body}
              </p>
              <Button onPress={() => void recorder.retry()}>{t.saveFailed.retry}</Button>
            </div>
          ) : (
            <div className="flex shrink-0 gap-space-2">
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

          {/* A free walk has no loop to stray from, so nothing offers the way home: this quiet
              button does, once the walker is some way from where they began, and hides it again.
              It stays in place while the way is shown, so focus stays on it. */}
          {view.failure !== 'save' && <BinButton bin={bin} />}
          {freeWayHome && view.failure !== 'save' && (
            <Button
              variant="quiet"
              data-testid="free-way-home"
              className="shrink-0 self-center"
              onPress={() => (showingWayHome ? wayHome.reset() : findWayHome())}
            >
              {showingWayHome ? offRouteStrings.freeHide : offRouteStrings.freeAction}
            </Button>
          )}
        </div>
      </section>

      {/* On a phone the map's own credit line is hidden (at large text it covered the walk) and
          the credits are the "i" at the bottom left, opposite "Centre on me". */}
      <div className="relative order-1 min-h-0 flex-1 max-md:[&_[data-testid=map-credits]]:hidden">
        <WalkMap
          ref={mapRef}
          className="size-full"
          aria-label={t.mapLabel}
          description={mapDescription}
          connector={bin.view.status === 'found' ? bin.view.line : null}
          drawConnector
          zoomControls
          route={routeLine}
          pinsUrl={configuredDogData()?.pins ?? null}
          {...placeTools.mapProps}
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

        {/* The notices sit over the top of the map, never over the panel or the buttons at its
            bottom corners (56 px: a 48 px button and its 8 px gap): they are as tall as the map
            beside them and no taller, and scroll inside that. At 200% text the map is
            a strip, so a card that is taller than it scrolls instead of covering Pause (B2). */}
        <div
          ref={noticesRef}
          role={noticesScroll ? 'group' : undefined}
          aria-label={noticesScroll ? t.noticesLabel : undefined}
          tabIndex={noticesScroll ? 0 : undefined}
          data-testid="walk-notices"
          className={cx(
            'pointer-events-none absolute inset-x-0 top-0 z-20 flex max-h-[calc(100%-56px)] flex-col gap-space-2 overflow-y-auto md:max-h-full overscroll-contain md:right-auto md:w-[28rem]',
            'pt-[calc(var(--ol-inset-top)+var(--ol-space-3))] pr-[max(var(--ol-space-3),var(--ol-inset-right))] pb-space-1 pl-[max(var(--ol-space-3),var(--ol-inset-left))] [&>*]:pointer-events-auto',
            noticesScroll && focusRing,
          )}
        >
          {/* Each notice is a NoticeSlot (M3): it fades in and rises, and leaves by closing its space. */}
          <NoticeSlot show={weak}>
            <Banner
              tone="warning"
              testId="gps-weak"
              icon={<Warning size={20} weight="fill" aria-hidden />}
            >
              {t.gpsWeak}
            </Banner>
          </NoticeSlot>
          <NoticeSlot show={view.locationLost} index={1}>
            <Banner
              testId="location-lost"
              tone="error"
              role="alert"
              icon={<Warning size={20} weight="fill" aria-hidden />}
            >
              <strong className="font-semibold">{t.locationLost.title}.</strong>{' '}
              {t.locationLost.body}
            </Banner>
          </NoticeSlot>
          <NoticeSlot show={showNotice && !nudging} index={2}>
            <Banner testId="screen-on-notice" onDismiss={() => setNoticeDismissed(true)}>
              <strong className="font-semibold">{t.screenOn.title}.</strong> {noticeText}
            </Banner>
          </NoticeSlot>
          {/* One card over the map at a time (at large text two covered it): finding the
              way back matters more than the screen-on and power notices, which return afterwards
              (the screen-on text was already spoken when it first appeared). */}
          <PowerNotice suppressed={nudging} />
          <OffRouteNudge
            update={offRoute.update}
            offerWayHome={offRoute.offerWayHome}
            wayHome={wayHome.wayHome}
            freeWalk={freeWalk}
            units={units}
            // On the phone and instant (decision 67): round the loop on screen the shorter way,
            // or back along the walker's own track.
            onFindWayHome={findWayHome}
            onDismiss={() => {
              recorder.dismissOffer();
              wayHome.reset();
            }}
          />
        </div>

        {/* My places: drops a private pin at the walker's own position. Above the credits "i" on a
            phone, bottom left; only once there is a fix to drop it at. Before the credits, so their
            open panel draws over it. */}
        {view.position && live && (
          <AddPlaceButton
            className="absolute bottom-[calc(var(--ol-space-2)*2+var(--ol-touch))] left-[max(var(--ol-space-3),var(--ol-inset-left))] z-20 md:bottom-space-6"
            onPress={() => {
              const here = view.position;
              if (here) placeTools.addAt({ lat: here[1], lng: here[0] });
            }}
          />
        )}
        <MapCredits
          placement="above"
          align="left"
          className="absolute bottom-space-2 left-[max(var(--ol-space-3),var(--ol-inset-left))] z-20 md:hidden"
        >
          {/* "Fix the map" lives with the credits: the map is OpenStreetMap's, so a missing bin
              or tap is added there. Nothing is sent to our server. */}
          {fixAt && <FixTheMapHelp at={fixAt} />}
        </MapCredits>
        {/* Bottom right: zoom (a phone's pair, side by side) and "Centre on me". Opposite the credits
            "i", clear of the notices above and of the panel below. */}
        <div className="pointer-events-none absolute right-[max(var(--ol-space-3),var(--ol-inset-right))] bottom-space-2 z-20 flex items-center gap-space-2 md:bottom-space-6">
          <MapZoom
            horizontal
            className="md:hidden"
            onZoomIn={() => mapRef.current?.zoomIn()}
            onZoomOut={() => mapRef.current?.zoomOut()}
          />
          {!follow.following && (
            <button
              type="button"
              data-testid="recentre"
              onClick={follow.recentre}
              aria-label={t.recentre}
              className={cx(
                'pointer-events-auto flex size-touch cursor-pointer items-center justify-center rounded-pill bg-bg text-text',
                'hover:bg-surface ol-press',
                focusRing,
              )}
            >
              <Crosshair size={24} weight="regular" aria-hidden />
            </button>
          )}
        </div>
      </div>

      <ConfirmDialog
        isOpen={confirmEnd}
        onOpenChange={setConfirmEnd}
        title={t.confirmEnd.title}
        body={t.confirmEnd.body(percent)}
        keepLabel={t.confirmEnd.keep}
        confirmLabel={t.confirmEnd.end}
        onConfirm={() => void finish()}
      />
      {placeTools.dialog}
    </main>
  );
}

function Banner({
  children,
  icon,
  tone = 'neutral',
  role,
  testId,
  onDismiss,
}: {
  children: ReactNode;
  icon?: ReactNode;
  tone?: 'neutral' | 'warning' | 'error';
  /** Only an urgent banner has a role: what a polite one says is said by a live region that was already there. */
  role?: 'alert';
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
            'ol-press -m-space-2 flex size-touch shrink-0 cursor-pointer items-center justify-center rounded-pill',
            focusRing,
          )}
        >
          <X size={20} weight="regular" aria-hidden />
        </button>
      )}
    </div>
  );
}
