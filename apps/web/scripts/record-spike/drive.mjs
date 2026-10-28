// T5: drives the screen-off recording test on an emulator.
//
//   node apps/web/scripts/record-spike/drive.mjs <serial> <fed-route.geojson> <out-dir>
//
// Feeds the route with `adb emu geo fix` (one point per PERIOD_MS) while a
// schedule of actions runs alongside: Start, screenshots, the notification
// shade, screen off, forced deep Doze, screen on, a screen recording, Stop,
// Export, and `adb pull` of the exported GeoJSON. Everything it did, and when,
// goes to <out-dir>/drive-log.json; the app's console goes to logcat.txt.
// Emulator only (`emu geo fix`); the app must be installed with permissions
// granted (device-setup.sh).
//
// With KILL_AT=<index>, it runs the kill test instead: screen off, then
// `am force-stop` at that point (no Doze, no Stop), relaunch, screenshot
// 07-recovered-after-kill.png, Export, and pull killed-walk.geojson.
//
// T14: with HARNESS=walk-native it drives the /dev/walk-native harness (the
// app's own recorder with its native journal) instead of the T5 spike: it
// opens the page over CDP after each launch, logs the recorder's `[walk]`
// lines too, and uses the T14 plan (11 minutes screen off, 5 of them in forced
// deep Doze; the notification shade is captured again after screen-on). With
// OFFLINE=1 it runs the airplane-mode test instead (see mainOffline).
import { execFile, spawn } from 'node:child_process';
import { createWriteStream, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';

const [SERIAL, ROUTE_PATH, OUT] = process.argv.slice(2);
if (!SERIAL || !ROUTE_PATH || !OUT) {
  console.error('usage: drive.mjs <serial> <fed-route.geojson> <out-dir>');
  process.exit(2);
}
const ADB = process.env.ADB ?? `${process.env.HOME}/Library/Android/sdk/platform-tools/adb`;
const PKG = 'app.offlead';
const PERIOD_MS = 1000;
const SCRATCH = process.env.T05_SCRATCH ?? OUT;
const KILL_AT = process.env.KILL_AT ? Number(process.env.KILL_AT) : undefined;
const HARNESS = process.env.HARNESS;
const OFFLINE = process.env.OFFLINE === '1';
/** Host port for the WebView's DevTools socket (slot 7: 9347). */
const CDP_PORT = Number(process.env.CDP_PORT ?? 9347);
const LOG_TAGS = [
  'Capacitor/Console:V',
  'ActivityManager:I',
  'DeviceIdleController:V',
  ...(HARNESS ? ['OffleadWalk:V'] : []),
  '*:S',
];

const coords = JSON.parse(readFileSync(ROUTE_PATH, 'utf8')).features[0].geometry.coordinates;
const last = coords.length - 1;
// Point indexes at which things happen (one index = one second of feeding),
// planned for the 811-point route and scaled down for shorter dry runs.
const T05_PLAN = {
  shotRecording: 15,
  shade: 22,
  screenOff: 40,
  checkOff: 100,
  dozeOn: 200,
  checkDoze: 260,
  dozeOff: 380,
  screenOn: 560,
  record: 562,
  shotAfter: 566,
  shade2: 574,
};
// T14: 11 minutes screen off (40 → 700), deep Doze forced for 5 of them.
const T14_PLAN = {
  shotRecording: 15,
  shade: 22,
  screenOff: 40,
  checkOff: 100,
  dozeOn: 200,
  checkDoze: 260,
  checkDoze2: 440,
  dozeOff: 500,
  screenOn: 700,
  record: 702,
  shotAfter: 706,
  shade2: 714,
};
const PLAN = HARNESS ? T14_PLAN : T05_PLAN;
const scale = Math.min(1, last / 810);
const AT = Object.fromEntries(Object.entries(PLAN).map(([k, i]) => [k, Math.round(i * scale)]));

mkdirSync(OUT, { recursive: true });
mkdirSync(SCRATCH, { recursive: true });
const run = promisify(execFile);
const log = {
  serial: SERIAL,
  periodMs: PERIOD_MS,
  fedPoints: coords.length,
  events: [],
  fedTimes: [],
};
const event = (name, detail) => {
  const at = Date.now();
  log.events.push({ name, at, ...(detail === undefined ? {} : { detail }) });
  console.log(
    `${new Date(at).toISOString()} ${name}${detail ? ` ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`,
  );
};

const adb = async (...args) =>
  (await run(ADB, ['-s', SERIAL, ...args], { maxBuffer: 64 << 20 })).stdout;
const shell = (...args) => adb('shell', ...args);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const until = (t) => sleep(Math.max(0, t - Date.now()));

async function screenshot(name) {
  const { stdout } = await run(ADB, ['-s', SERIAL, 'exec-out', 'screencap', '-p'], {
    encoding: 'buffer',
    maxBuffer: 64 << 20,
  });
  writeFileSync(join(OUT, name), stdout);
  event('screenshot', name);
}

/** Taps the first on-screen node whose text or content-desc is exactly `label`. */
async function tap(label) {
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      await shell('uiautomator', 'dump', '/sdcard/t05-ui.xml');
      const xml = await adb('exec-out', 'cat', '/sdcard/t05-ui.xml');
      const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const node = new RegExp(`<node[^>]*(?:text|content-desc)="${escaped}"[^>]*>`).exec(xml);
      const bounds = node && /bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(node[0]);
      if (bounds) {
        const [x1, y1, x2, y2] = bounds.slice(1).map(Number);
        await shell(
          'input',
          'tap',
          String(Math.round((x1 + x2) / 2)),
          String(Math.round((y1 + y2) / 2)),
        );
        event('tap', label);
        return;
      }
    } catch (error) {
      console.warn(`tap ${label}: ${error.message}`);
    }
    await sleep(1000);
  }
  throw new Error(`Couldn't find "${label}" on screen`);
}

async function deviceState(name) {
  const [power, deep, light, services] = await Promise.all([
    shell('dumpsys', 'power'),
    shell('dumpsys', 'deviceidle', 'get', 'deep'),
    shell('dumpsys', 'deviceidle', 'get', 'light'),
    shell('dumpsys', 'activity', 'services', PKG),
  ]);
  event(name, {
    wakefulness: /mWakefulness=(\w+)/.exec(power)?.[1],
    deepIdle: deep.trim(),
    lightIdle: light.trim(),
    serviceRunning: /BackgroundGeolocationService|WalkRecorderService/.test(services),
    foreground: /isForeground=true/.test(services),
    foregroundTypes: /types=(0x[0-9a-f]+)/.exec(services)?.[1],
    notificationPosted: /foregroundNoti=Notification\(channel=\S+/.exec(services)?.[0],
  });
}

/** Runs one expression in the app's WebView over CDP (debug builds expose DevTools). */
async function cdpEval(expression) {
  const pid = (await shell('pidof', PKG)).trim();
  await adb('forward', `tcp:${CDP_PORT}`, `localabstract:webview_devtools_remote_${pid}`);
  try {
    const targets = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json`)).json();
    const page = targets.find((t) => t.type === 'page') ?? targets[0];
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.onopen = resolve;
      ws.onerror = reject;
    });
    const reply = await new Promise((resolve) => {
      ws.onmessage = (message) => {
        const data = JSON.parse(String(message.data));
        if (data.id === 1) resolve(data.result?.result?.value);
      };
      ws.send(
        JSON.stringify({
          id: 1,
          method: 'Runtime.evaluate',
          params: { expression, awaitPromise: true, returnByValue: true },
        }),
      );
    });
    ws.close();
    return reply;
  } finally {
    await adb('forward', '--remove', `tcp:${CDP_PORT}`).catch(() => {});
  }
}

/** HARNESS: opens /dev/<HARNESS> in the app (it starts on the goal screen). */
async function openHarness() {
  if (!HARNESS) return;
  for (let attempt = 0; attempt < 10; attempt++) {
    try {
      await cdpEval(`location.assign('/dev/${HARNESS}')`);
      await sleep(4000);
      const path = await cdpEval('location.pathname');
      if (path === `/dev/${HARNESS}`) {
        event('harness-opened', HARNESS);
        return;
      }
    } catch (error) {
      console.warn(`open harness: ${error.message}`);
    }
    await sleep(1000);
  }
  throw new Error(`Couldn't open /dev/${HARNESS}`);
}

async function expandShade(shot) {
  await shell('cmd', 'statusbar', 'expand-notifications');
  await sleep(1500);
  if (shot) await screenshot(shot);
  else await sleep(2500);
  await shell('cmd', 'statusbar', 'collapse');
  event('shade-closed');
}

async function feed(t0, stopAt = coords.length) {
  for (let i = 0; i < stopAt; i++) {
    await until(t0 + i * PERIOD_MS);
    const [lng, lat] = coords[i];
    await adb('emu', 'geo', 'fix', String(lng), String(lat));
    log.fedTimes.push(Date.now());
    if (i % 60 === 0) event('fed', `${i + 1}/${coords.length}`);
  }
  event('feed-done');
}

let recorder;
async function schedule(t0) {
  const at = (i) => until(t0 + i * PERIOD_MS);
  await at(AT.shotRecording);
  await screenshot('02-recording.png');
  await at(AT.shade);
  await expandShade('03-notification-shade.png');
  await at(AT.screenOff);
  await shell('input', 'keyevent', 'KEYCODE_SLEEP');
  event('screen-off');
  await sleep(2000);
  await deviceState('state-screen-off');
  await at(AT.checkOff);
  await deviceState('state-screen-off-1min');
  await at(AT.dozeOn);
  event('doze-force-idle', (await shell('dumpsys', 'deviceidle', 'force-idle', 'deep')).trim());
  await at(AT.checkDoze);
  await deviceState('state-deep-doze');
  if (AT.checkDoze2 !== undefined) {
    await at(AT.checkDoze2);
    await deviceState('state-deep-doze-2');
  }
  await at(AT.dozeOff);
  event('doze-unforce', (await shell('dumpsys', 'deviceidle', 'unforce')).trim());
  await deviceState('state-after-doze');
  await at(AT.screenOn);
  await shell('input', 'keyevent', 'KEYCODE_WAKEUP');
  await shell('wm', 'dismiss-keyguard');
  event('screen-on');
  await at(AT.record);
  recorder = spawn(ADB, [
    '-s',
    SERIAL,
    'shell',
    'screenrecord',
    '--time-limit',
    '16',
    '--size',
    '720x1600',
    '/sdcard/t05.mp4',
  ]);
  event('screenrecord-start');
  await at(AT.shotAfter);
  await screenshot('04-after-screen-on.png');
  await at(AT.shade2);
  await expandShade(HARNESS ? '08-notification-after-screen-on.png' : undefined);
}

async function main() {
  // Logcat: the app's console ([T05] lines), activity manager and Doze.
  await adb('logcat', '-c');
  const logcat = spawn(ADB, ['-s', SERIAL, 'logcat', '-v', 'epoch', ...LOG_TAGS]);
  logcat.stdout.pipe(createWriteStream(join(OUT, 'logcat.txt')));

  await shell('input', 'keyevent', 'KEYCODE_WAKEUP');
  await shell('wm', 'dismiss-keyguard');
  // On battery, so Doze and app standby apply as they would in a pocket.
  await shell('dumpsys', 'battery', 'unplug');
  event('battery-unplugged');
  await shell('am', 'force-stop', PKG);
  await adb('emu', 'geo', 'fix', String(coords[0][0]), String(coords[0][1]));
  await shell('am', 'start', '-W', '-n', `${PKG}/.MainActivity`);
  event('app-launched');
  await sleep(4000);
  await openHarness();
  await screenshot('01-before.png');

  await tap('Start');
  await sleep(1500);
  const t0 = Date.now();
  log.t0 = t0;
  await Promise.all([feed(t0), schedule(t0)]);

  await sleep(4000);
  await screenshot('05-before-stop.png');
  await tap('Stop');
  await sleep(2000);
  await tap('Export GeoJSON');
  await sleep(2500);
  await screenshot('06-after-export.png');

  const lines = readFileSync(join(OUT, 'logcat.txt'), 'utf8').split('\n');
  const exported = lines
    .map((l) => / to (\/\S+\.geojson)/.exec(l)?.[1])
    .filter(Boolean)
    .at(-1);
  if (!exported) throw new Error('No export path in logcat');
  event('exported', exported);
  await adb('pull', exported, join(OUT, 'recorded-track.geojson'));
  event('pulled', 'recorded-track.geojson');

  if (recorder && recorder.exitCode === null)
    await new Promise((resolve) => recorder.on('exit', resolve));
  await adb('pull', '/sdcard/t05.mp4', join(SCRATCH, 't05-after-screen-on.mp4'));
  event('pulled', 't05-after-screen-on.mp4');

  await shell('dumpsys', 'deviceidle', 'unforce');
  await shell('dumpsys', 'battery', 'reset');
  event('battery-reset');
  logcat.kill();
  writeFileSync(join(OUT, 'drive-log.json'), JSON.stringify(log, null, 1) + '\n');
}

async function startRecording() {
  await adb('logcat', '-c');
  const logcat = spawn(ADB, ['-s', SERIAL, 'logcat', '-v', 'epoch', ...LOG_TAGS]);
  logcat.stdout.pipe(createWriteStream(join(OUT, 'logcat.txt')));
  await shell('input', 'keyevent', 'KEYCODE_WAKEUP');
  await shell('wm', 'dismiss-keyguard');
  await shell('dumpsys', 'battery', 'unplug');
  event('battery-unplugged');
  await shell('am', 'force-stop', PKG);
  await adb('emu', 'geo', 'fix', String(coords[0][0]), String(coords[0][1]));
  await shell('am', 'start', '-W', '-n', `${PKG}/.MainActivity`);
  event('app-launched');
  await sleep(4000);
  await openHarness();
  await tap('Start');
  await sleep(1500);
  return logcat;
}

async function exportAndPull(name) {
  await tap('Export GeoJSON');
  await sleep(2500);
  const lines = readFileSync(join(OUT, 'logcat.txt'), 'utf8').split('\n');
  const exported = lines
    .map((l) => / to (\/\S+\.geojson)/.exec(l)?.[1])
    .filter(Boolean)
    .at(-1);
  if (!exported) throw new Error('No export path in logcat');
  event('exported', exported);
  await adb('pull', exported, join(OUT, name));
  event('pulled', name);
}

async function mainKill() {
  const logcat = await startRecording();
  const t0 = Date.now();
  log.t0 = t0;
  log.killAt = KILL_AT;
  const actions = (async () => {
    await until(t0 + 20 * PERIOD_MS);
    await shell('input', 'keyevent', 'KEYCODE_SLEEP');
    event('screen-off');
    await until(t0 + 80 * PERIOD_MS);
    await deviceState('state-screen-off-1min');
    await until(t0 + (KILL_AT - 30) * PERIOD_MS);
    await deviceState('state-before-kill');
  })();
  await Promise.all([feed(t0, KILL_AT), actions]);
  await shell('am', 'force-stop', PKG);
  event('killed', { fedPoints: KILL_AT });
  await sleep(3000);
  await shell('input', 'keyevent', 'KEYCODE_WAKEUP');
  await shell('wm', 'dismiss-keyguard');
  event('screen-on');
  await shell('am', 'start', '-W', '-n', `${PKG}/.MainActivity`);
  event('app-relaunched');
  await sleep(5000);
  await openHarness();
  await sleep(2000);
  await screenshot('07-recovered-after-kill.png');
  await exportAndPull('killed-walk.geojson');
  await shell('dumpsys', 'battery', 'reset');
  event('battery-reset');
  logcat.kill();
  writeFileSync(join(OUT, 'drive-log.json'), JSON.stringify(log, null, 1) + '\n');
}

/**
 * OFFLINE=1 (T14): airplane mode mid-walk. Start online (the harness
 * prefetches the loop's tiles), switch airplane mode on, then:
 * - reload the map (a new MapLibre map, so nothing comes from its memory) and
 *   zoom out to 11.5, a zoom the map never showed online, so those tiles can
 *   only come from the prefetch; then back to the loop;
 * - the negative control: clear the tile cache and do the same again;
 * - keep feeding fixes throughout, then airplane mode off, Stop, Export.
 */
async function mainOffline() {
  // A clean app: no tiles in Cache Storage or the WebView's HTTP cache from
  // earlier runs, so the only copies are what this walk prefetches and what
  // the map itself shows online.
  await shell('pm', 'clear', PKG);
  for (const perm of ['ACCESS_FINE_LOCATION', 'ACCESS_COARSE_LOCATION', 'POST_NOTIFICATIONS'])
    await shell('pm', 'grant', PKG, `android.permission.${perm}`);
  event('app-data-cleared');
  const logcat = await startRecording();
  const t0 = Date.now();
  log.t0 = t0;
  const stopAt = Math.min(coords.length, 200);
  const at = (i) => until(t0 + i * PERIOD_MS);
  const zoomOut = () =>
    cdpEval(
      'window.__walkMap?.map?.jumpTo({ zoom: 11.5 }); new Promise((r) => setTimeout(() => r(true), 5000))',
    );
  const backToLoop = () =>
    cdpEval('window.__walkMap?.flyToLoop(); new Promise((r) => setTimeout(() => r(true), 6000))');
  const actions = (async () => {
    await at(25);
    await screenshot('09-online-before-airplane.png');
    await shell('cmd', 'connectivity', 'airplane-mode', 'enable');
    event('airplane-on');
    await at(35);
    event('online-in-page', await cdpEval('navigator.onLine'));
    await tap('Reload map');
    await sleep(6000);
    await zoomOut();
    await screenshot('10-airplane-cached-zoom-11.png');
    await backToLoop();
    await screenshot('11-airplane-cached-loop.png');
    event(
      'tile-cache',
      await cdpEval('document.querySelector("[data-testid=tile-cache]")?.textContent'),
    );
    await at(95);
    await tap('Clear tile cache');
    await sleep(1000);
    await tap('Reload map');
    await sleep(6000);
    await zoomOut();
    await screenshot('12-airplane-no-cache-zoom-11.png');
    await backToLoop();
    await screenshot('13-airplane-no-cache-loop.png');
    event(
      'tile-cache-cleared',
      await cdpEval('document.querySelector("[data-testid=tile-cache]")?.textContent'),
    );
    await at(stopAt - 5);
    await screenshot('14-airplane-still-recording.png');
  })();
  await Promise.all([feed(t0, stopAt), actions]);
  await shell('cmd', 'connectivity', 'airplane-mode', 'disable');
  event('airplane-off');
  await sleep(3000);
  await tap('Stop');
  await sleep(2500);
  await exportAndPull('recorded-track.geojson');
  await shell('dumpsys', 'battery', 'reset');
  event('battery-reset');
  logcat.kill();
  writeFileSync(join(OUT, 'drive-log.json'), JSON.stringify(log, null, 1) + '\n');
}

(OFFLINE ? mainOffline() : KILL_AT ? mainKill() : main()).catch(async (error) => {
  console.error(error);
  try {
    await shell('dumpsys', 'deviceidle', 'unforce');
    await shell('dumpsys', 'battery', 'reset');
    if (OFFLINE) await shell('cmd', 'connectivity', 'airplane-mode', 'disable');
  } catch {
    // best effort
  }
  writeFileSync(
    join(OUT, 'drive-log.json'),
    JSON.stringify({ ...log, error: String(error) }, null, 1) + '\n',
  );
  process.exit(1);
});
