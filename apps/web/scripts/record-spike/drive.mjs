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

const coords = JSON.parse(readFileSync(ROUTE_PATH, 'utf8')).features[0].geometry.coordinates;
const last = coords.length - 1;
// Point indexes at which things happen (one index = one second of feeding),
// planned for the 811-point route and scaled down for shorter dry runs.
const PLAN = {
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
    serviceRunning: services.includes('BackgroundGeolocationService'),
    foreground: /isForeground=true/.test(services),
    foregroundTypes: /types=(0x[0-9a-f]+)/.exec(services)?.[1],
    notificationPosted: /foregroundNoti=Notification\(channel=\S+/.exec(services)?.[0],
  });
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
  await expandShade();
}

async function main() {
  // Logcat: the app's console ([T05] lines), activity manager and Doze.
  await adb('logcat', '-c');
  const logcat = spawn(ADB, [
    '-s',
    SERIAL,
    'logcat',
    '-v',
    'epoch',
    'Capacitor/Console:V',
    'ActivityManager:I',
    'DeviceIdleController:V',
    '*:S',
  ]);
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
  const logcat = spawn(ADB, [
    '-s',
    SERIAL,
    'logcat',
    '-v',
    'epoch',
    'Capacitor/Console:V',
    'ActivityManager:I',
    'DeviceIdleController:V',
    '*:S',
  ]);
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
  await screenshot('07-recovered-after-kill.png');
  await exportAndPull('killed-walk.geojson');
  await shell('dumpsys', 'battery', 'reset');
  event('battery-reset');
  logcat.kill();
  writeFileSync(join(OUT, 'drive-log.json'), JSON.stringify(log, null, 1) + '\n');
}

(KILL_AT ? mainKill() : main()).catch(async (error) => {
  console.error(error);
  try {
    await shell('dumpsys', 'deviceidle', 'unforce');
    await shell('dumpsys', 'battery', 'reset');
  } catch {
    // best effort
  }
  writeFileSync(
    join(OUT, 'drive-log.json'),
    JSON.stringify({ ...log, error: String(error) }, null, 1) + '\n',
  );
  process.exit(1);
});
