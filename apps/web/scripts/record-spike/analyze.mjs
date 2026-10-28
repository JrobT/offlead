// T5: checks a recorded track against the fed route.
//
//   node apps/web/scripts/record-spike/analyze.mjs <evidence-dir>
//   node apps/web/scripts/record-spike/analyze.mjs <kill-dir> --kill <fed-route.geojson>
//
// Reads fed-route.geojson, recorded-track.geojson, drive-log.json and
// logcat.txt from <evidence-dir>; writes summary.json and summary.csv there.
// Pass criteria (plan T5 / SPEC F5): no gap between fixes over 30 s, distance
// within ±5% of the fed route, the track persisted at least every 10 s.
// With --kill it reads killed-walk.geojson instead and reports how much of
// the track survived `am force-stop`.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { haversineM, lineLengthM } from './route.mjs';

export const MAX_GAP_MS = 30_000;
export const MAX_DISTANCE_ERROR = 0.05;
export const MAX_SAVE_INTERVAL_MS = 10_000;
/** A recorded fix within this of a fed point came from it (fed points are 3.6 m apart). */
const MATCH_M = 1;

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : NaN;
};
const percentile = (xs, p) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : NaN;
};
const maxOf = (xs) => (xs.length ? Math.max(...xs) : null);
function round(x, digits = 1) {
  if (x === null || x === undefined || !Number.isFinite(x)) return x ?? null;
  const f = 10 ** digits;
  return Math.round(x * f) / f;
}

/** Metres from point p to segment ab, on a local flat projection. */
function pointSegmentM(p, a, b) {
  const kx = 111_320 * Math.cos((p[1] * Math.PI) / 180);
  const ky = 110_574;
  const [ax, ay] = [(a[0] - p[0]) * kx, (a[1] - p[1]) * ky];
  const [bx, by] = [(b[0] - p[0]) * kx, (b[1] - p[1]) * ky];
  const [dx, dy] = [bx - ax, by - ay];
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
  return Math.hypot(ax + t * dx, ay + t * dy);
}

/**
 * `[T05] ...` console lines from logcat (`-v epoch`), with their device time in
 * ms. T14's harness logs `[T14] ...` in the same formats, and its native
 * recorder logs `[walk] journal points=N ... screen=on|off` for every fix it
 * journals (screen off counts as hidden).
 */
export function parseLog(logcat) {
  const saves = [];
  const journal = [];
  const ticks = [];
  const lifecycle = [];
  for (const line of logcat.split('\n')) {
    const head = /^\s*(\d+\.\d+).*\[(?:T05|T14|walk)\] (.*)$/.exec(line);
    if (!head) continue;
    const at = Math.round(Number(head[1]) * 1000);
    const msg = head[2];
    const screen = /screen=(\w+)/.exec(msg)?.[1];
    const vis =
      /visibility=(\w+)/.exec(msg)?.[1] ?? (screen && (screen === 'off' ? 'hidden' : 'visible'));
    let m;
    if ((m = /^saved points=(\d+) distanceM=([\d.]+) reason=(\w+)/.exec(msg))) {
      saves.push({
        at,
        points: +m[1],
        distanceM: +m[2],
        reason: m[3],
        tookMs: Number(/tookMs=(\d+)/.exec(msg)?.[1] ?? NaN),
        visibility: vis,
      });
    } else if ((m = /^journal points=(\d+)/.exec(msg))) {
      journal.push({ at, points: +m[1], visibility: vis });
    } else if ((m = /^tick=(\d+)/.exec(msg))) {
      ticks.push({ at, tick: +m[1], visibility: vis });
    } else if ((m = /^(?:lifecycle|visibility)=(\w+)$/.exec(msg))) {
      lifecycle.push({ at, event: m[1] });
    } else if ((m = /^recovered points=(\d+) total=(\d+)/.exec(msg))) {
      lifecycle.push({ at, event: 'recovered', recovered: +m[1], total: +m[2] });
    }
  }
  return { saves, journal, ticks, lifecycle };
}

const intervalsOf = (events) => events.slice(1).map((e, i) => ({ ...e, ms: e.at - events[i].at }));

/**
 * Matches each recorded fix to the fed point it came from (the emulator keeps
 * slightly less precision: nearest fed point within MATCH_M, moving forward),
 * which also gives the offset between the device clock and the host clock.
 */
function matchFixes(fedCoords, recCoords, times, fedTimes) {
  const matched = [];
  let prev = -1;
  for (const c of recCoords) {
    const from = prev < 0 ? 0 : Math.max(0, prev - 2);
    const to = prev < 0 ? fedCoords.length : Math.min(fedCoords.length, prev + 120);
    let best;
    let bestM = Infinity;
    for (let i = from; i < to; i++) {
      const m = haversineM(c, fedCoords[i]);
      if (m < bestM) [best, bestM] = [i, m];
    }
    if (bestM <= MATCH_M) {
      matched.push(best);
      prev = best;
    } else matched.push(undefined);
  }
  const offsets = matched.flatMap((idx, i) =>
    idx === undefined || !fedTimes[idx] ? [] : [times[i] - fedTimes[idx]],
  );
  return { matched, clockOffsetMs: median(offsets) };
}

export function analyse(dir) {
  const fed = readJson(join(dir, 'fed-route.geojson')).features[0];
  const rec = readJson(join(dir, 'recorded-track.geojson')).features[0];
  const drive = readJson(join(dir, 'drive-log.json'));
  const log = parseLog(readFileSync(join(dir, 'logcat.txt'), 'utf8'));

  const fedCoords = fed.geometry.coordinates;
  const recCoords = rec.geometry.coordinates;
  const times = rec.properties.times;
  const at = (name) => drive.events.find((e) => e.name === name)?.at;
  const { matched, clockOffsetMs } = matchFixes(fedCoords, recCoords, times, drive.fedTimes);
  const hostTime = (t) => t - clockOffsetMs;

  const phases = [
    { name: 'Screen on, before', from: -Infinity, to: at('screen-off') },
    { name: 'Screen off', from: at('screen-off'), to: at('doze-force-idle') },
    { name: 'Screen off, forced deep Doze', from: at('doze-force-idle'), to: at('doze-unforce') },
    { name: 'Screen off, after Doze', from: at('doze-unforce'), to: at('screen-on') },
    { name: 'Screen on, after', from: at('screen-on'), to: Infinity },
  ];
  const phaseOf = (hostT) => phases.find((p) => hostT >= p.from && hostT < p.to)?.name ?? 'unknown';

  const intervals = [];
  for (let i = 1; i < times.length; i++) {
    intervals.push({
      index: i,
      at: hostTime(times[i]),
      ms: times[i] - times[i - 1],
      phase: phaseOf(hostTime(times[i])),
    });
  }
  const maxGap = intervals.reduce((m, x) => (x.ms > m.ms ? x : m), { ms: 0 });
  const screenOff = intervals.filter((x) => x.at >= at('screen-off') && x.at < at('screen-on'));

  const matchedIdx = matched.filter((i) => i !== undefined);
  const firstIdx = Math.min(...matchedIdx);
  const lastIdx = Math.max(...matchedIdx);
  const uniqueMatched = new Set(matchedIdx);
  const deviations = recCoords.map((p) => {
    let best = Infinity;
    for (let i = 1; i < fedCoords.length; i++)
      best = Math.min(best, pointSegmentM(p, fedCoords[i - 1], fedCoords[i]));
    return best;
  });

  const fedLengthM = lineLengthM(fedCoords);
  const recRawM = lineLengthM(recCoords);
  const recDistanceM = rec.properties.distanceM;

  // Logcat times are device times; move them onto the host clock too.
  const toHost = (events) => events.map((e) => ({ ...e, at: hostTime(e.at) }));
  const saves = toHost(log.saves);
  const journal = toHost(log.journal);
  const ticks = toHost(log.ticks);
  const lifecycle = toHost(log.lifecycle);
  const recording = (e) => e.reason !== 'stop';
  const saveIntervals = intervalsOf(saves).filter(recording);
  const journalIntervals = intervalsOf(journal);
  const durable = [...saves.filter(recording), ...journal].sort((a, b) => a.at - b.at);
  const durableIntervals = intervalsOf(durable);
  // The crash-loss bound: how long each received fix waited until a durable
  // write (Dexie or journal) covered it. Unlike the gap between writes, this
  // ignores holes where no new fix arrived.
  let maxUnsavedFixS = 0;
  for (let i = 0, j = 0; i < times.length; i++) {
    while (j < durable.length && durable[j].points < i + 1) j++;
    if (j >= durable.length) break;
    maxUnsavedFixS = Math.max(maxUnsavedFixS, (durable[j].at - hostTime(times[i])) / 1000);
  }
  const hidden = (e) => e.visibility === 'hidden';
  const tickIntervals = intervalsOf(ticks);

  const byPhase = phases.map((p) => {
    const xs = intervals.filter((x) => x.phase === p.name);
    return {
      phase: p.name,
      seconds:
        Number.isFinite(p.from) && Number.isFinite(p.to)
          ? Math.round((p.to - p.from) / 1000)
          : null,
      fixes: xs.length,
      maxGapS: xs.length ? Math.max(...xs.map((x) => x.ms)) / 1000 : null,
    };
  });
  const sinceScreenOff = (e) => (e ? round((e.at - at('screen-off')) / 1000) : null);
  const stalled = saves.find((s) => s.tookMs > MAX_SAVE_INTERVAL_MS);

  const summary = {
    fed: {
      points: fedCoords.length,
      lengthM: round(fedLengthM),
      feedSeconds: round((drive.fedTimes.at(-1) - drive.fedTimes[0]) / 1000),
    },
    recorded: {
      points: recCoords.length,
      distanceM: round(recDistanceM),
      rawDistanceM: round(recRawM),
      distanceErrorPct: round(((recDistanceM - fedLengthM) / fedLengthM) * 100, 2),
      rawDistanceErrorPct: round(((recRawM - fedLengthM) / fedLengthM) * 100, 2),
      fedPointsReceived: uniqueMatched.size,
      fedPointsMissedInsideWindow: lastIdx - firstIdx + 1 - uniqueMatched.size,
      firstFedIndex: firstIdx,
      lastFedIndex: lastIdx,
      unmatchedFixes: matched.length - matchedIdx.length,
      maxDeviationM: round(Math.max(...deviations), 2),
      p95DeviationM: round(percentile(deviations, 0.95), 2),
    },
    gaps: {
      maxGapS: maxGap.ms / 1000,
      maxGapPhase: maxGap.phase,
      gapsOver30s: intervals.filter((x) => x.ms > MAX_GAP_MS).length,
      medianIntervalS: median(intervals.map((x) => x.ms)) / 1000,
      screenOffSeconds: round((at('screen-on') - at('screen-off')) / 1000),
      screenOffFixes: screenOff.length,
      screenOffMaxGapS: maxOf(screenOff.map((x) => x.ms / 1000)),
      pageMaxDeliveryGapS:
        rec.properties.maxDeliveryGapMs === undefined
          ? null
          : rec.properties.maxDeliveryGapMs / 1000,
      top: [...intervals]
        .sort((a, b) => b.ms - a.ms)
        .slice(0, 5)
        .map((x) => ({ s: x.ms / 1000, phase: x.phase, index: x.index })),
    },
    dexie: {
      saves: saves.length,
      whileHidden: saves.filter(hidden).length,
      maxIntervalS: round(maxOf(saveIntervals.map((s) => s.ms / 1000)), 2),
      maxSaveTookS: round(maxOf(saves.map((s) => s.tookMs / 1000).filter(Number.isFinite)), 2),
      firstStalledSaveSecondsAfterScreenOff: stalled
        ? round((stalled.at - stalled.tookMs - at('screen-off')) / 1000)
        : null,
      lastSavedPoints: saves.at(-1)?.points,
    },
    journal: {
      writes: journal.length,
      whileHidden: journal.filter(hidden).length,
      maxIntervalS: round(maxOf(journalIntervals.map((s) => s.ms / 1000)), 2),
      maxIntervalWhileHiddenS: round(
        maxOf(journalIntervals.filter(hidden).map((s) => s.ms / 1000)),
        2,
      ),
    },
    durable: {
      maxIntervalS: round(maxOf(durableIntervals.map((s) => s.ms / 1000)), 2),
      maxUnsavedFixS: round(maxUnsavedFixS, 2),
    },
    timers: {
      ticks: ticks.length,
      // A tick is logged every 30 s of a 1 s setInterval; longer means timers were throttled or stopped.
      maxTickIntervalS: round(maxOf(tickIntervals.map((t) => t.ms / 1000)), 1),
      expectedTickIntervalS: 30,
    },
    lifecycle: lifecycle.map((e) => ({ ...e, secondsAfterScreenOff: sinceScreenOff(e) })),
    clockOffsetMs,
    phases: byPhase,
    deviceStates: drive.events
      .filter((e) => e.name.startsWith('state-'))
      .map((e) => ({ name: e.name, ...e.detail })),
  };
  summary.pass = {
    noGapOver30s: summary.gaps.gapsOver30s === 0,
    distanceWithin5pct: Math.abs(summary.recorded.distanceErrorPct) <= MAX_DISTANCE_ERROR * 100,
    persistedAtLeastEvery10s: summary.durable.maxIntervalS <= MAX_SAVE_INTERVAL_MS / 1000,
    dexieAloneAtLeastEvery10s: summary.dexie.maxIntervalS <= MAX_SAVE_INTERVAL_MS / 1000,
    serviceForegroundWhileScreenOff: summary.deviceStates.every((s) => s.foreground),
  };
  return {
    summary,
    fedCoords,
    recCoords,
    intervals,
    saveIntervals,
    journalIntervals,
    phases,
    drive,
  };
}

export function analyseKill(dir, fedPath) {
  const fedCoords = readJson(fedPath).features[0].geometry.coordinates;
  const rec = readJson(join(dir, 'killed-walk.geojson')).features[0];
  const drive = readJson(join(dir, 'drive-log.json'));
  const log = parseLog(readFileSync(join(dir, 'logcat.txt'), 'utf8'));
  const times = rec.properties.times;
  const { clockOffsetMs } = matchFixes(fedCoords, rec.geometry.coordinates, times, drive.fedTimes);
  const at = (name) => drive.events.find((e) => e.name === name)?.at;
  const killedAt = at('killed');
  const lastFedAt = drive.fedTimes.at(-1);
  const before = (e) => e.at - clockOffsetMs <= killedAt;
  const lastSave = log.saves.filter(before).at(-1);
  const lastJournal = log.journal.filter(before).at(-1);
  const recoveredLine = log.lifecycle.find((e) => e.event === 'recovered');
  const pointsAtKill = drive.fedTimes.length;
  const summary = {
    screenOffBeforeKillS: round((killedAt - at('screen-off')) / 1000),
    fedBeforeKill: pointsAtKill,
    recoveredWalkPoints: times.length,
    recoveredFromJournal: recoveredLine?.recovered ?? 0,
    lastRecoveredFixBeforeKillS: round((killedAt - (times.at(-1) - clockOffsetMs)) / 1000),
    lastFedBeforeKillS: round((killedAt - lastFedAt) / 1000),
    trackLostS: round((lastFedAt - (times.at(-1) - clockOffsetMs)) / 1000),
    dexieOnly: {
      lastSavedPoints: lastSave?.points ?? 0,
      lastSaveBeforeKillS: lastSave
        ? round((killedAt - (lastSave.at - clockOffsetMs)) / 1000)
        : null,
    },
    journal: {
      lastJournaledPoints: lastJournal?.points ?? 0,
      lastWriteBeforeKillS: lastJournal
        ? round((killedAt - (lastJournal.at - clockOffsetMs)) / 1000)
        : null,
    },
    clockOffsetMs,
  };
  summary.pass = { lostAtMost10s: summary.trackLostS <= 10 };
  return summary;
}

function toCsv(s) {
  const rows = [
    ['metric', 'value', 'unit', 'limit', 'pass'],
    ['fed route length', s.fed.lengthM, 'm', '', ''],
    ['fed points', s.fed.points, '', '', ''],
    ['feed duration', s.fed.feedSeconds, 's', '', ''],
    ['recorded points', s.recorded.points, '', '', ''],
    ['recorded distance (jitter-filtered)', s.recorded.distanceM, 'm', '', ''],
    ['distance error', s.recorded.distanceErrorPct, '%', '±5', s.pass.distanceWithin5pct],
    ['recorded distance (raw)', s.recorded.rawDistanceM, 'm', '', ''],
    [
      'raw distance error',
      s.recorded.rawDistanceErrorPct,
      '%',
      '±5',
      Math.abs(s.recorded.rawDistanceErrorPct) <= 5,
    ],
    ['fed points missed inside recording', s.recorded.fedPointsMissedInsideWindow, '', '', ''],
    ['max deviation from fed route', s.recorded.maxDeviationM, 'm', '', ''],
    ['longest gap between fixes', s.gaps.maxGapS, 's', '30', s.pass.noGapOver30s],
    ['gaps over 30 s', s.gaps.gapsOver30s, '', '0', s.pass.noGapOver30s],
    ['screen off for', s.gaps.screenOffSeconds, 's', '>= 300', s.gaps.screenOffSeconds >= 300],
    ['fixes while screen off', s.gaps.screenOffFixes, '', '', ''],
    [
      'longest gap while screen off',
      s.gaps.screenOffMaxGapS,
      's',
      '30',
      (s.gaps.screenOffMaxGapS ?? Infinity) <= 30,
    ],
    ['longest page-side delivery gap', s.gaps.pageMaxDeliveryGapS ?? '', 's', '', ''],
    ['Dexie saves', s.dexie.saves, '', '', ''],
    ['Dexie saves while page hidden', s.dexie.whileHidden, '', '', ''],
    [
      'longest gap between Dexie saves',
      s.dexie.maxIntervalS,
      's',
      '10',
      s.pass.dexieAloneAtLeastEvery10s,
    ],
    ['slowest Dexie save', s.dexie.maxSaveTookS ?? '', 's', '', ''],
    ['native journal writes', s.journal.writes, '', '', ''],
    [
      'longest gap between journal writes while hidden',
      s.journal.maxIntervalWhileHiddenS ?? '',
      's',
      '10',
      (s.journal.maxIntervalWhileHiddenS ?? Infinity) <= 10,
    ],
    [
      'longest gap between persisted writes (Dexie or journal)',
      s.durable.maxIntervalS,
      's',
      '10',
      s.pass.persistedAtLeastEvery10s,
    ],
    [
      'longest a received fix waited to be persisted (crash-loss bound)',
      s.durable.maxUnsavedFixS,
      's',
      '10',
      s.durable.maxUnsavedFixS <= 10,
    ],
    [
      'longest gap between timer ticks (expected 30 s)',
      s.timers.maxTickIntervalS ?? '',
      's',
      '',
      '',
    ],
  ];
  return rows.map((r) => r.join(',')).join('\n') + '\n';
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [dir = '.', flag, fedPath] = process.argv.slice(2);
  const summary = flag === '--kill' ? analyseKill(dir, fedPath) : analyse(dir).summary;
  writeFileSync(join(dir, 'summary.json'), JSON.stringify(summary, null, 2) + '\n');
  if (flag !== '--kill') writeFileSync(join(dir, 'summary.csv'), toCsv(summary));
  console.log(JSON.stringify(summary, null, 2));
}
