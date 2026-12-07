// End-to-end check in a real (headless) Chromium: the control page tracks a fake
// webcam made from photos, the OBS overlay follows it, and nothing logs an error.
//
//   node test/browser/smoke.mjs [fake-webcam.y4m]
//
// Needs puppeteer-core (or puppeteer) and a Chromium. Environment:
//   CHROME=/path/to/chrome          browser binary (otherwise @sparticuz/chromium or puppeteer's own)
//   PUPPETEER_DIR=/path/with/node_modules   where to find puppeteer(-core) if not installed here
//   SHOTS=/dir                      save screenshots there
// Without a .y4m file Chromium's built-in test pattern is used (no face: tracking
// checks are skipped, everything else still runs).
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(import.meta.url);
const { createApp } = require('../../server.js');

const fromDir = process.env.PUPPETEER_DIR ? createRequire(path.join(process.env.PUPPETEER_DIR, 'x.js')) : require;
const load = async (name) => { try { const m = await import(fromDir.resolve(name)); return m.default ?? m; } catch { return null; } };
const puppeteer = (await load('puppeteer-core')) || (await load('puppeteer'));
if (!puppeteer) { console.error('puppeteer-core not found (set PUPPETEER_DIR)'); process.exit(2); }

let executablePath = process.env.CHROME;
const extraArgs = [];
if (!executablePath) {
  const chromium = await load('@sparticuz/chromium');
  if (chromium) { executablePath = await chromium.executablePath(); extraArgs.push(...chromium.args.filter((a) => !/single-process|use-gl|use-angle|headless/.test(a))); }
}

const video = process.argv[2];
const SHOTS = process.env.SHOTS;
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok, detail }); console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcvt-smoke-'));
const app = createApp({ root: ROOT, dataDir, port: 0, log: { warn() {}, error() {} } });
const port = await app.listen('127.0.0.1');
const origin = `http://localhost:${port}`;

const browser = await puppeteer.launch({
  executablePath,
  headless: true,
  args: [
    ...extraArgs,
    '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
    ...(video ? [`--use-file-for-fake-video-capture=${video}`] : []),
    '--autoplay-policy=no-user-gesture-required', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist',
    '--no-sandbox', '--window-size=1280,800',
  ],
  defaultViewport: { width: 1280, height: 800 },
  protocolTimeout: 120000,
});

/** Open a page and record everything that went wrong on it. */
async function open(url, label) {
  const page = await browser.newPage();
  page.problems = [];
  page.on('pageerror', (e) => page.problems.push(`[${label}] page error: ${e.message}`));
  page.on('console', (m) => {
    const t = m.text();
    // MediaPipe logs its INFO lines through console.error.
    if (m.type() === 'error' && !/WebGL|GPU stall|swiftshader|GroupMarkerNotSet|^INFO: /i.test(t)) page.problems.push(`[${label}] console.error: ${t}`);
  });
  page.on('requestfailed', (r) => { if (!/storage\.googleapis|unpkg|mc-heads|minotar/.test(r.url())) page.problems.push(`[${label}] request failed: ${r.url()} ${r.failure()?.errorText}`); });
  page.on('response', (r) => { if (r.status() >= 400) page.problems.push(`[${label}] HTTP ${r.status()}: ${r.url()}`); });
  await page.goto(url, { waitUntil: 'load' });
  return page;
}

try {
  // ---------------------------------------------------------------- control page
  const control = await open(`${origin}/?autostart`, 'control');
  await control.waitForFunction(() => window.app?.stage && window.app.gui, { timeout: 30000 });
  check('control page initialises', true);

  await control.waitForFunction(() => window.app.tracker.running, { timeout: 60000 }).then(
    () => check('webcam starts (autostart)', true),
    async () => check('webcam starts (autostart)', false, await control.evaluate(() => document.getElementById('status-text').textContent)),
  );

  if (video) {
    const found = await control.waitForFunction(() => window.app.tracker.raw, { timeout: 60000 }).then(() => true, () => false);
    check('face found in the fake webcam', found, await control.evaluate(() => document.getElementById('status-text').textContent));
    // Sample the pipeline for a while (the fake video cycles neutral -> eyes closed -> neutral -> waving).
    const samples = [];
    const t0 = Date.now();
    while (Date.now() - t0 < 9000) {
      samples.push(await control.evaluate(() => {
        const a = window.app, t = a.tracker, r = t.raw;
        const p = a.head.pose, arms = a.armFilter.arms;
        return {
          face: !!r, blinkL: p.blinkL, blinkR: p.blinkR, eyeL: p.eyeL, eyeR: p.eyeR,
          yaw: p.headYaw, pitch: p.headPitch, roll: p.headRoll, mouth: r?.mouth ?? null,
          armsSeen: [arms.left.seen, arms.right.seen], fps: t.fps, delegates: { ...t.delegates },
          finite: [p.headYaw, p.headPitch, p.headRoll, p.lean, ...arms.left.q.toArray(), ...arms.right.q.toArray()].every(Number.isFinite),
          pose: !!t.pose, poseLm: !!t.poseImage,
        };
      }));
      await sleep(100);
    }
    const withFace = samples.filter((s) => s.face);
    check('tracking produced face samples', withFace.length > samples.length * 0.4, `${withFace.length}/${samples.length}`);
    check('pose values always finite', samples.every((s) => s.finite));
    check('blink detected during the eyes-closed clip', samples.some((s) => s.blinkL && s.blinkR), `max eye closure ${Math.max(...samples.map((s) => Math.max(s.eyeL, s.eyeR))).toFixed(2)}`);
    check('eyes open during the neutral clip', samples.some((s) => s.face && !s.blinkL && !s.blinkR));
    check('body tracker loaded and running', samples.some((s) => s.pose && s.poseLm));
    const last = samples.at(-1);
    console.log(`      tracking ${last.fps.toFixed(1)} fps, delegates ${JSON.stringify(last.delegates)}`);
    if (SHOTS) await control.screenshot({ path: path.join(SHOTS, 'control.png') });
  }

  // ---------------------------------------------------------------- OBS overlay
  const overlay = await open(`${origin}/overlay`, 'overlay');
  await overlay.waitForFunction(() => window.app?.remote, { timeout: 30000 });
  const gotPoses = await overlay.waitForFunction(() => window.app.remote.buf.length > 0, { timeout: 15000 }).then(() => true, () => false);
  check('overlay receives live poses', gotPoses);
  if (gotPoses) {
    const o = await overlay.evaluate(() => ({ delay: window.app.remote.delay, finite: Object.values(window.app.remotePose).every((v) => typeof v !== 'number' || Number.isFinite(v)) }));
    check('overlay pose finite, small render delay', o.finite && o.delay < 60, `delay ${o.delay.toFixed(1)} ms`);
  }
  const overlayCount = await control.evaluate(() => window.app.overlays);
  check('control page sees the overlay', overlayCount === 1, `count ${overlayCount}`);
  // A settings change reaches the overlay without a reload.
  await control.evaluate(() => { window.app.settings.scene.fov = 42; window.app.save(); });
  const fovSynced = await overlay.waitForFunction(() => window.app.settings.scene.fov === 42, { timeout: 5000 }).then(() => true, () => false);
  check('settings change reaches the overlay', fovSynced);
  if (SHOTS) await overlay.screenshot({ path: path.join(SHOTS, 'overlay.png'), omitBackground: true });

  // ---------------------------------------------------------------- robustness
  // Webcam unplugged (track ended by the system): the app reconnects by itself.
  await control.evaluate(() => { const tr = window.app.tracker.stream.getVideoTracks()[0]; tr.stop(); tr.dispatchEvent(new Event('ended')); });
  const back = await control.waitForFunction(() => window.app.tracker.running && window.app.tracker.stream?.getVideoTracks()[0]?.readyState === 'live', { timeout: 20000 }).then(() => true, () => false);
  check('webcam reconnects after being unplugged', back);

  // GPU reset: rendering pauses and resumes.
  const ctx = await control.evaluate(async () => {
    const r = window.app.stage.renderer;
    r.forceContextLoss();
    await new Promise((res) => setTimeout(res, 300));
    const lost = window.app.stage.contextLost;
    r.forceContextRestore();
    await new Promise((res) => setTimeout(res, 800));
    return { lost, restored: !window.app.stage.contextLost };
  });
  check('survives a WebGL context loss', ctx.lost && ctx.restored, JSON.stringify(ctx));

  // Malformed messages from the server are ignored.
  await overlay.evaluate(() => { window.app.onLink({ type: 'pose', t: 'x' }); window.app.onLink({ type: 'state', state: { settings: { tracking: { smoothing: 'NaN' } } } }); });
  await sleep(300);
  check('overlay ignores malformed messages', await overlay.evaluate(() => Number.isFinite(window.app.settings.tracking.smoothing)));

  // Stop / start webcam quickly several times (race conditions).
  await control.evaluate(async () => {
    const a = window.app;
    for (let i = 0; i < 4; i++) { a.startCamera(); await new Promise((r) => setTimeout(r, 30)); a.stopCamera(); }
    await a.startCamera();
  });
  await sleep(1500);
  const camState = await control.evaluate(() => ({ running: window.app.tracker.running, live: window.app.tracker.stream?.getTracks().filter((t) => t.readyState === 'live').length }));
  check('rapid stop/start leaves exactly one live camera', camState.running && camState.live === 1, JSON.stringify(camState));

  const problems = [...control.problems, ...overlay.problems];
  check('no errors in either page', problems.length === 0, problems.slice(0, 8).join(' | '));
} catch (e) {
  check('smoke test ran to completion', false, e.stack);
} finally {
  await browser.close().catch(() => {});
  await app.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
