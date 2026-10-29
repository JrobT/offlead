// GPX export (decision 55): one walk from its detail screen, every walk from Settings. Reads
// walks through lib/db/walks (never the tables), makes the file with the core's pure serializer
// and hands it to the platform's ShareProvider: a download in the browser, the system share sheet
// in the Android app (the file sits in cache/share, which "Delete all data" empties).
import {
  GPX_MIME_TYPE,
  gpxFileName,
  walksToGpx,
  type GpxWalk,
  type Loop,
  type Walk,
} from '@offlead/core';
import type { OffleadDB } from '../../lib/db/schema';
import { loadShareProvider } from '../../lib/platform/share';
import type { ShareProvider } from '../../lib/platform/types';
import { localDateStamp } from '../share/cardText';
import { historyStrings } from './historyStrings';

export interface ExportDeps {
  /** Tests pass a database in; the app loads its own on demand (Dexie stays out of the shell chunk). */
  db?: OffleadDB;
  share?: ShareProvider;
  /** Epoch ms for "today" in the all-walks file name. */
  now?: number;
}

export type ExportResult =
  { status: 'done'; fileName: string; count: number } | { status: 'empty' } | { status: 'missing' };

const loadDb = async (db?: OffleadDB): Promise<OffleadDB> =>
  db ?? (await import('../../lib/db/schema')).db;

/** The track's name in the file: the loop's name, or "Free walk". */
const walkName = (loop: Loop | undefined): string => loop?.autoName || historyStrings.freeWalk;

const toGpxWalk = (walk: Walk, loop: Loop | undefined): GpxWalk => ({
  name: walkName(loop),
  startedAt: walk.startedAt,
  track: walk.track,
  ...(walk.pauses ? { pauses: walk.pauses } : {}),
});

async function send(gpx: string, fileName: string, share?: ShareProvider): Promise<void> {
  const provider = share ?? (await loadShareProvider());
  const blob = new Blob([gpx], { type: GPX_MIME_TYPE });
  await provider.shareFile({ blob, fileName }, historyStrings.exportShareTitle);
}

/** Exports one finished walk. `missing` when there is no such walk (or it is a draft). */
export async function exportWalk(walkId: string, deps: ExportDeps = {}): Promise<ExportResult> {
  const db = await loadDb(deps.db);
  const { finishedWalk } = await import('../../lib/db/walks');
  const walk = await finishedWalk(walkId, db);
  if (!walk) return { status: 'missing' };
  const loop = walk.loopId ? await db.loops.get(walk.loopId) : undefined;
  const fileName = gpxFileName('walk', localDateStamp(walk.startedAt));
  await send(walksToGpx([toGpxWalk(walk, loop)]), fileName, deps.share);
  return { status: 'done', fileName, count: 1 };
}

/** Exports every finished walk, oldest first, in one file. `empty` when there are none. */
export async function exportAllWalks(deps: ExportDeps = {}): Promise<ExportResult> {
  const db = await loadDb(deps.db);
  const { finishedWalks } = await import('../../lib/db/walks');
  const walks = (await finishedWalks(db)).reverse();
  if (walks.length === 0) return { status: 'empty' };
  const loopIds = [...new Set(walks.flatMap((w) => (w.loopId ? [w.loopId] : [])))];
  const loops = new Map<string, Loop>();
  for (const loop of await db.loops.bulkGet(loopIds)) if (loop) loops.set(loop.id, loop);
  const fileName = gpxFileName('walks', localDateStamp(deps.now ?? Date.now()));
  const gpx = walksToGpx(
    walks.map((w) => toGpxWalk(w, w.loopId ? loops.get(w.loopId) : undefined)),
  );
  await send(gpx, fileName, deps.share);
  return { status: 'done', fileName, count: walks.length };
}
