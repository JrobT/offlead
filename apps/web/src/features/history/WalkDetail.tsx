// One finished walk (SPEC J4): the recorded route, the stats, "Walk this loop
// again" (starts T12 with the saved geometry, no new generation) and delete.
import { NO_VALUE } from '@offlead/core';
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { Screen, useDocumentTitle } from '../../app/Screen';
import { isLocked } from '../../lib/entitlement/limits';
import { useEntitlement } from '../../lib/entitlement/useEntitlement';
import { LockChip } from '../unlock/LockChip';
import { Button } from '../../ui/Button';
import { EmptyState } from '../../ui/EmptyState';
import { Handover } from '../../ui/Handover';
import { RoutePreview } from '../summary/RoutePreview';
import { WALKING_PATH, type WalkingRouteState } from '../walking/paths';
import { DeleteWalkDialog } from './DeleteWalkDialog';
import { rememberDeletedWalk } from './deletedWalk';
import { distanceText, durationText, whenText } from './format';
import { exportWalk } from './gpxExport';
import { historyStrings } from './historyStrings';
import { useWalkDetail, type DetailState } from './useWalkDetail';

const t = historyStrings.detail;

export function WalkDetail() {
  useDocumentTitle(t.title);
  const { walkId = '' } = useParams();
  const navigate = useNavigate();
  const { state, remove, deleteFailed } = useWalkDetail(walkId);
  const toWalks = () => void navigate('/walks', { replace: true });

  // The screen around it is the same in every state, so loading hands over to what was loaded
  // with a crossfade and a light blur (M9) instead of one screen replacing another.
  return (
    <Screen as="main" insetTop>
      <Handover
        loading={state.status === 'loading'}
        fallback={
          <p role="status" className="text-body text-text-muted">
            {t.loading}
          </p>
        }
      >
        {state.status === 'missing' && (
          <EmptyState
            as="h1"
            pose="oops"
            title={t.missingTitle}
            body={t.missingBody}
            action={<Button onPress={toWalks}>{t.missingAction}</Button>}
          />
        )}
        {state.status === 'ready' && (
          <Detail
            state={state}
            walkId={walkId}
            remove={remove}
            deleteFailed={deleteFailed}
            toWalks={toWalks}
          />
        )}
      </Handover>
    </Screen>
  );
}

function Detail({
  state,
  walkId,
  remove,
  deleteFailed,
  toWalks,
}: {
  state: Extract<DetailState, { status: 'ready' }>;
  walkId: string;
  remove: () => Promise<boolean>;
  deleteFailed: boolean;
  toWalks: () => void;
}) {
  const navigate = useNavigate();
  const { unlocked } = useEntitlement();
  const [confirming, setConfirming] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportFailed, setExportFailed] = useState(false);

  const { walk, loop, units, segments } = state;
  const name = loop?.autoName || historyStrings.freeWalk;
  const stats = [
    { id: 'distance', label: t.stats.distance, value: distanceText(walk.distanceM, units) },
    { id: 'steps', label: t.stats.steps, value: walk.stepsEst.toLocaleString('en-GB') },
    {
      id: 'green',
      label: t.stats.green,
      // 0% green means "not measured" (a free walk; see finishWalk.ts).
      value: walk.greenShare > 0 ? `${Math.round(walk.greenShare * 100)}%` : NO_VALUE,
    },
    { id: 'parks', label: t.stats.parks, value: String(walk.parksPassed.length) },
    { id: 'new-parks', label: t.stats.newParks, value: String(walk.newParks.length) },
  ];

  const again = () => {
    if (!loop) return;
    const route: WalkingRouteState = { loopId: loop.id, loop };
    void navigate(WALKING_PATH, { state: route });
  };
  const exportGpx = async () => {
    if (isLocked('gpx', unlocked)) {
      return;
    }
    setExporting(true);
    setExportFailed(false);
    try {
      if ((await exportWalk(walkId)).status === 'missing') setExportFailed(true);
    } catch {
      setExportFailed(true);
    } finally {
      setExporting(false);
    }
  };
  const confirmDelete = async () => {
    setConfirming(false);
    if (await remove()) {
      // The data is gone; the list this returns to shows the row collapsing away (M7).
      rememberDeletedWalk(walk);
      toWalks();
    }
  };

  return (
    <div className="flex flex-col gap-space-4">
      <Button variant="quiet" className="self-start" onPress={toWalks}>
        {t.back}
      </Button>
      <header>
        <h1 className="m-0 font-display text-display-l font-black">{name}</h1>
        <p className="m-0 text-body text-text-muted">{whenText(walk.startedAt)}</p>
      </header>

      <section aria-label={t.statsLabel} className="flex flex-col gap-space-3">
        <div className="rounded-lg bg-surface p-space-3">
          <p className="m-0 text-caption font-semibold text-text-muted">{t.stats.time}</p>
          <p data-testid="detail-time" className="m-0 font-display text-display-xl font-black">
            {durationText(walk.durationSec)}
          </p>
        </div>
        <dl className="m-0 grid grid-cols-2 gap-space-2">
          {stats.map((s) => (
            <div key={s.id} className="rounded-lg bg-surface p-space-3">
              <dt className="text-caption font-semibold text-text-muted">{s.label}</dt>
              <dd
                data-testid={`detail-${s.id}`}
                className="m-0 font-display text-title font-extrabold"
              >
                {s.value}
              </dd>
            </div>
          ))}
        </dl>
      </section>

      {segments.length > 0 ? (
        <RoutePreview segments={segments} />
      ) : (
        <p className="text-body text-text-muted">{t.noRoute}</p>
      )}

      <div className="flex flex-col gap-space-2">
        {loop && <Button onPress={again}>{t.again}</Button>}
        {isLocked('gpx', unlocked) ? (
          <div className="flex items-center gap-space-2">
            <span className="font-body text-body text-text-muted">{historyStrings.gpx.locked}</span>
            <LockChip feature="gpx" />
          </div>
        ) : (
          <Button
            variant="quiet"
            // aria-disabled, not disabled: the focus stays on the button while the file is made.
            aria-disabled={exporting || undefined}
            onPress={exporting ? undefined : () => void exportGpx()}
          >
            {t.exportGpx}
          </Button>
        )}
        <Button variant="quiet" onPress={() => setConfirming(true)}>
          {t.delete}
        </Button>
        <p role="status" className="min-h-6 text-body text-text-muted">
          {deleteFailed ? t.deleteFailed : exportFailed ? t.exportFailed : ''}
        </p>
      </div>
      <DeleteWalkDialog
        isOpen={confirming}
        onOpenChange={setConfirming}
        onConfirm={() => void confirmDelete()}
      />
    </div>
  );
}
