import { SettingsUnlockRow } from '../unlock/SettingsUnlockRow';
import { isLocked } from '../../lib/entitlement/limits';
import { useEntitlement } from '../../lib/entitlement/useEntitlement';
import { LockChip } from '../unlock/LockChip';
import { historyStrings as historyT } from '../history/historyStrings';
import { CaretLeft } from '@phosphor-icons/react/dist/csr/CaretLeft';
import { CALIBRATE_DEFAULTS, formatSpeed, type CalibratedPace } from '@offlead/core';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router';
import { devPagesEnabled } from '../../app/dev/registry';
import { Screen, useDocumentTitle } from '../../app/Screen';
import { useGoBack } from '../../app/back';
import { updateSettings, useSettings, useTheme, type ThemeChoice } from '../../lib/settings';
import { setUsageCounts } from '../../lib/telemetry';
import { Button } from '../../ui/Button';
import { MadeBy } from '../../ui/PropaAppsMark';
import { Segmented } from '../../ui/Segmented';
import { MapCredits } from '../loops/MapCredits';
import { ConfirmDialog } from '../walking/ConfirmDialog';
import { Field } from '../walk/Field';
import { exportAllWalks } from '../history/gpxExport';
import { PlacesSection } from '../places/PlacesSection';
import { deleteAllData, reloadAfterDelete } from './deleteAllData';
import {
  convertPaceForm,
  paceLimitsShown,
  parsePaceForm,
  recalibrate,
  seedPaceForm,
  type PaceForm,
} from './paceSettings';
import { PRIVACY_PATH, TERMS_PATH } from './paths';
import { settingsStrings as t } from './settingsStrings';
import { useDeleteDone } from './useDeleteDone';

const themeOptions = [
  { value: 'system', label: t.theme.system },
  { value: 'light', label: t.theme.light },
  { value: 'dark', label: t.theme.dark },
];
const unitOptions = [
  { value: 'km', label: t.units.km },
  { value: 'mi', label: t.units.mi },
];
const usageOptions = [
  { value: 'on', label: t.usage.on },
  { value: 'off', label: t.usage.off },
];
const paceOptions = [
  { value: 'auto', label: t.paceMode.auto },
  { value: 'manual', label: t.paceMode.manual },
];

const linkClass =
  'flex min-h-touch items-center font-body text-body font-semibold text-primary underline underline-offset-4 outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid focus-visible:outline-accent';

/** A callback ref that focuses its element the first time it mounts, and scrolls it into view. */
function focusOnce(el: HTMLElement | null) {
  if (!el || el.dataset.focused) return;
  el.dataset.focused = 'true';
  el.focus();
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section className="mt-space-5" aria-labelledby={id}>
      <h2 id={id} className="font-display text-subtitle font-extrabold">
        {title}
      </h2>
      {children}
    </section>
  );
}

/**
 * Behind the gear on Walk (SPEC §9): theme, units, pace, credits, legal links and
 * "Delete all data". It's a page of its own with a Back control, so the tab bar stays out
 * of the way. Every change saves at once through `updateSettings`, which republishes to
 * `useSettings`, so every screen sees it.
 */
export function SettingsScreen() {
  useDocumentTitle(t.title);
  const { unlocked } = useEntitlement();
  const [theme, setTheme] = useTheme();
  const { settings } = useSettings();
  const goBack = useGoBack();
  const units = settings?.units ?? 'km';
  const paceMode = settings?.paceMode ?? 'auto';
  const usageOn = settings?.shareUsageCounts !== false;

  const [calibrated, setCalibrated] = useState<CalibratedPace | undefined>();
  // The manual fields, in the units shown (storage stays metres).
  const [paceForm, setPaceForm] = useState<PaceForm | undefined>();
  const shownUnits = useRef(units);
  const [paceError, setPaceError] = useState(false);
  const [paceSaved, setPaceSaved] = useState(false);
  const seeded = useRef(false);

  const [exportState, setExportState] = useState<'idle' | 'working' | 'empty' | 'error'>('idle');
  const [confirmOpen, setConfirmOpen] = useState(false);
  // The reload after a delete opens this screen again: say it's done.
  const deleteDone = useDeleteDone();
  const [deleteState, setDeleteState] = useState<'idle' | 'working' | 'done' | 'error'>(
    deleteDone ? 'done' : 'idle',
  );

  // Auto pace: recalibrate whenever the screen opens in auto mode (or the user switches to it).
  const ready = settings !== null;
  useEffect(() => {
    if (!ready || paceMode !== 'auto') return;
    let live = true;
    recalibrate().then(
      (result) => live && setCalibrated(result),
      () => undefined, // the database is unavailable; the saved pace stays
    );
    return () => {
      live = false;
    };
  }, [ready, paceMode]);

  // Fill the manual fields once the settings load, from the saved pace in the shown units;
  // when the units change after that, convert what is in them (typed or not) to match.
  useEffect(() => {
    if (!settings) return;
    if (!seeded.current) {
      seeded.current = true;
      shownUnits.current = units;
      setPaceForm(seedPaceForm(units, settings));
      return;
    }
    if (shownUnits.current === units) return;
    const from = shownUnits.current;
    shownUnits.current = units;
    setPaceForm((form) => form && convertPaceForm(form, from, units));
  }, [settings, units]);

  function choosePaceMode(value: string) {
    setPaceSaved(false);
    setPaceError(false);
    void updateSettings({ paceMode: value as 'auto' | 'manual' }).then(() => {
      if (settings) setPaceForm(seedPaceForm(units, settings));
    });
  }

  /** Applies at once (nothing more is queued or sent), then saves, like the theme. */
  function chooseUsage(value: string) {
    const on = value === 'on';
    setUsageCounts(on);
    void updateSettings({ shareUsageCounts: on });
  }

  function savePace(event: FormEvent) {
    event.preventDefault();
    const pace = paceForm && parsePaceForm(paceForm, units);
    setPaceSaved(false);
    setPaceError(!pace);
    if (!pace) return;
    // The saved pace becomes what the fields were filled from, so an unchanged save stays exact.
    setPaceForm((form) => form && { ...form, anchor: pace });
    void updateSettings({ ...pace, paceMode: 'manual' }).then(() => setPaceSaved(true));
  }

  async function exportAll() {
    setExportState('working');
    try {
      const result = await exportAllWalks();
      setExportState(result.status === 'empty' ? 'empty' : 'idle');
    } catch {
      setExportState('error');
    }
  }

  async function confirmDelete() {
    setDeleteState('working');
    try {
      await deleteAllData();
      seeded.current = false;
      setCalibrated(undefined);
      setPaceForm(undefined);
      setDeleteState('done');
      // Nothing the running page holds may outlive the delete (S8).
      reloadAfterDelete();
    } catch {
      setDeleteState('error');
    }
  }

  const limits = paceLimitsShown(units);
  const speed = settings ? formatSpeed(settings.metresPerMinute / 60, units) : '';

  return (
    <div className="flex h-dvh flex-col bg-bg text-text">
      <div aria-hidden="true" className="h-[var(--ol-inset-top)] shrink-0" />
      <main className="relative min-h-0 flex-1 overflow-y-auto">
        <Screen>
          <div className="flex min-h-touch items-center">
            <button
              type="button"
              onClick={goBack}
              className="ol-press -ml-space-2 flex min-h-touch items-center gap-space-1 rounded-pill pr-space-3 pl-space-2 font-body text-body font-semibold text-primary outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid focus-visible:outline-accent"
            >
              <CaretLeft size={24} weight="bold" aria-hidden />
              {t.back}
            </button>
          </div>
          <h1 className="mt-space-3 font-display text-display-l font-black">{t.title}</h1>

          <Section id="theme-heading" title={t.themeLabel}>
            <Segmented
              className="mt-space-3 w-full"
              aria-labelledby="theme-heading"
              value={theme}
              onChange={(value) => void setTheme(value as ThemeChoice)}
              options={themeOptions}
            />
          </Section>

          <Section id="units-heading" title={t.unitsLabel}>
            <Segmented
              className="mt-space-3 w-full"
              aria-labelledby="units-heading"
              value={units}
              onChange={(value) => void updateSettings({ units: value as 'km' | 'mi' })}
              options={unitOptions}
              isDisabled={!settings}
            />
          </Section>

          <Section id="pace-heading" title={t.paceLabel}>
            <p className="mt-space-2 font-body text-body text-text-muted">{t.paceIntro}</p>
            <Segmented
              className="mt-space-3 w-full"
              aria-labelledby="pace-heading"
              value={paceMode}
              onChange={choosePaceMode}
              options={paceOptions}
              isDisabled={!settings}
            />
            {paceMode === 'auto' ? (
              <p className="mt-space-3 font-body text-body" data-testid="pace-auto">
                {calibrated && calibrated.paceSamples > 0
                  ? t.paceAutoLearned(calibrated.paceSamples, speed)
                  : t.paceAutoNone(CALIBRATE_DEFAULTS.minWalks)}
              </p>
            ) : (
              <form onSubmit={savePace} noValidate className="mt-space-3 flex flex-col gap-space-3">
                <Field
                  label={t.perMinuteLabel[units]}
                  value={paceForm?.perMinute ?? ''}
                  onChange={(v) => {
                    setPaceForm((form) => form && { ...form, perMinute: v });
                    setPaceSaved(false);
                  }}
                  inputMode="decimal"
                />
                <Field
                  label={t.perStepLabel[units]}
                  value={paceForm?.perStep ?? ''}
                  onChange={(v) => {
                    setPaceForm((form) => form && { ...form, perStep: v });
                    setPaceSaved(false);
                  }}
                  inputMode="decimal"
                />
                <div aria-live="polite" className="font-body text-small">
                  {paceError && (
                    <p className="m-0 text-error">
                      {t.paceError(units, limits.perMinute, limits.perStep)}
                    </p>
                  )}
                  {paceSaved && <p className="m-0 text-text-muted">{t.paceSaved}</p>}
                </div>
                <Button type="submit">{t.paceSave}</Button>
              </form>
            )}
          </Section>

          <Section id="unlock-heading" title="Offlead Unlock">
            <SettingsUnlockRow />
          </Section>

          <Section id="usage-heading" title={t.usageLabel}>
            <p className="mt-space-2 font-body text-body text-text-muted">{t.usageIntro}</p>
            <Segmented
              className="mt-space-3 w-full"
              aria-labelledby="usage-heading"
              value={usageOn ? 'on' : 'off'}
              onChange={chooseUsage}
              options={usageOptions}
              isDisabled={!settings}
            />
            <p aria-live="polite" className="m-0 mt-space-2 font-body text-small text-text-muted">
              {usageOn ? '' : t.usageOff}
            </p>
          </Section>

          <Section id="about-heading" title={t.aboutLabel}>
            <ul className="m-0 mt-space-2 flex list-none flex-col p-0">
              <li>
                <a href={PRIVACY_PATH} className={linkClass}>
                  {t.privacy}
                </a>
              </li>
              <li>
                <a href={TERMS_PATH} className={linkClass}>
                  {t.terms}
                </a>
              </li>
              <li className="flex min-h-touch items-center justify-between">
                <span className="font-body text-body">{t.mapCredits}</span>
                <MapCredits placement="below" label={t.mapCredits} />
              </li>
            </ul>
          </Section>

          <PlacesSection />

          <Section id="export-heading" title={t.exportLabel}>
            <p className="mt-space-2 font-body text-body text-text-muted">{t.exportIntro}</p>
            {isLocked('gpx', unlocked) ? (
              <div className="mt-space-3 flex items-center gap-space-2">
                <span className="font-body text-body text-text-muted">{historyT.gpx.locked}</span>
                <LockChip feature="gpx" />
              </div>
            ) : (
              <Button
                variant="secondary"
                className="mt-space-3 w-full"
                // aria-disabled, not disabled: the focus stays on the button while the file is made.
                aria-disabled={exportState === 'working' || undefined}
                onPress={exportState === 'working' ? undefined : () => void exportAll()}
              >
                {exportState === 'working' ? t.exportWorking : t.exportButton}
              </Button>
            )}
            <div aria-live="polite" className="mt-space-2 font-body text-small">
              {exportState === 'empty' && <p className="m-0 text-text-muted">{t.exportEmpty}</p>}
              {exportState === 'error' && <p className="m-0 text-error">{t.exportError}</p>}
            </div>
          </Section>

          <Section id="data-heading" title={t.dataLabel}>
            <p className="mt-space-2 font-body text-body text-text-muted">{t.dataBody}</p>
            <Button
              variant="secondary"
              className="mt-space-3 w-full"
              // aria-disabled, not disabled: a disabled button drops the focus
              // the dialog just handed back, and the "Deleting…" text stays readable.
              aria-disabled={deleteState === 'working' || undefined}
              onPress={deleteState === 'working' ? undefined : () => setConfirmOpen(true)}
            >
              {deleteState === 'working' ? t.deleteAll.working : t.deleteAll.button}
            </Button>
            <div aria-live="polite" className="mt-space-2 font-body text-small">
              {deleteState === 'done' && (
                <p
                  // The page has just reloaded, so this would never be heard: focus takes the
                  // reader to it (a landing point, no ring; A1).
                  ref={deleteDone ? focusOnce : undefined}
                  tabIndex={-1}
                  className="m-0 text-text-muted outline-none"
                >
                  {t.deleteAll.done}
                </p>
              )}
              {deleteState === 'error' && <p className="m-0 text-error">{t.deleteAll.error}</p>}
            </div>
          </Section>

          {devPagesEnabled && (
            // Device test builds only (VITE_DEV_PAGES=true); compiled out of production.
            <section className="mt-space-5">
              <Link
                to="/dev"
                className="font-body text-body font-semibold text-primary underline underline-offset-4"
              >
                Developer pages
              </Link>
            </section>
          )}
          <footer className="mt-space-6">
            <MadeBy />
          </footer>
        </Screen>
      </main>
      <ConfirmDialog
        isOpen={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={t.deleteAll.prompt}
        body={t.confirmBody}
        keepLabel={t.deleteAll.cancel}
        confirmLabel={t.deleteAll.confirm}
        onConfirm={() => void confirmDelete()}
      />
    </div>
  );
}
