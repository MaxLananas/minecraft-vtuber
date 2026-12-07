import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HeadFilter, headTarget, eyeClosures } from '../src/head.js';
import { settings, rawFace, rng, gauss, std } from './helpers.js';

/** Run the filter like the app does: tracker at `fps`, rendering at 60 fps. */
function run(filter, s, frames, rawAt, { fps = 30, renderFps = 60, start = 0 } = {}) {
  const out = [];
  for (let i = 0; i < frames; i++) {
    const now = (start + i) * (1000 / renderFps);
    const trackIdx = Math.floor((now / 1000) * fps);
    const raw = rawAt(trackIdx, now);
    const sample = raw === undefined ? null : { raw, seq: trackIdx, t: trackIdx / fps };
    out.push({ ...filter.update(sample, s, 1 / renderFps, now) });
  }
  return out;
}

test('headTarget applies neutral, sensitivity, mirror and limits', () => {
  const s = settings();
  s.tracking.neutral.yaw = 0.1;
  const t = headTarget(rawFace({ yaw: 0.3, pitch: 0.2, roll: -0.1 }), s.tracking);
  assert.ok(Math.abs(t.headYaw - -0.2) < 1e-9, 'mirrored and relative to neutral');
  assert.ok(Math.abs(t.headPitch - 0.2) < 1e-9);
  assert.ok(Math.abs(t.headRoll - 0.1) < 1e-9);
  s.tracking.mirror = false;
  assert.ok(Math.abs(headTarget(rawFace({ yaw: 0.3 }), s.tracking).headYaw - 0.2) < 1e-9);
  assert.equal(headTarget(rawFace({ yaw: 10 }), s.tracking).headYaw, 1.3, 'limited');
  s.tracking.pitchInvert = true;
  assert.ok(headTarget(rawFace({ pitch: 0.2 }), s.tracking).headPitch < 0);
});

test('converges to a held pose', () => {
  const f = new HeadFilter(), s = settings();
  const out = run(f, s, 120, () => rawFace({ yaw: -0.4, pitch: 0.15 }));
  const last = out.at(-1);
  assert.ok(Math.abs(last.headYaw - 0.4) < 0.01, `yaw ${last.headYaw}`);
  assert.ok(Math.abs(last.headPitch - 0.15) < 0.01);
});

test('jitter at rest is strongly reduced', () => {
  const r = rng(7), f = new HeadFilter(), s = settings();
  const raw = [];
  const out = run(f, s, 600, (i) => { const v = 0.2 + gauss(r) * 0.01; raw[i] = v; return rawFace({ yaw: v }); });
  const outStd = std(out.slice(120).map((p) => p.headYaw));
  const rawStd = std(raw.slice(60).filter((v) => v !== undefined));
  // Default smoothing (0.7): ~0.27 measured. A plain 1€ filter without the speed
  // deadband reached 0.35 with the same lag on fast turns.
  assert.ok(outStd < rawStd * 0.32, `output jitter ${outStd} vs raw ${rawStd}`);
  assert.ok(outStd < 0.004, 'well under a quarter of a degree');
});

test('fast turns are followed with little lag', () => {
  const f = new HeadFilter(), s = settings();
  // 0 -> 0.8 rad over 0.25 s, then hold.
  const out = run(f, s, 60, (i) => rawFace({ yaw: -Math.min(0.8, (i / 30) * 3.2) }));
  const at = (ms) => out[Math.round(ms / (1000 / 60))].headYaw;
  assert.ok(at(400) > 0.6, `after 0.4 s: ${at(400)}`);
  assert.ok(at(700) > 0.75, `after 0.7 s: ${at(700)}`);
});

test('a single wild frame is ignored, a persistent change is accepted', () => {
  const f = new HeadFilter(), s = settings();
  const spike = run(f, s, 120, (i) => rawFace({ yaw: i === 30 ? -1.2 : 0 }));
  assert.ok(Math.max(...spike.map((p) => Math.abs(p.headYaw))) < 0.02, 'one-frame glitch rejected');
  assert.ok(f.rejected >= 1);
  const f2 = new HeadFilter();
  const real = run(f2, s, 120, (i) => rawFace({ yaw: i >= 30 ? -1.0 : 0 }));
  assert.ok(real.at(-1).headYaw > 0.9, 'a real big turn gets through after a few frames');
});

test('blinks use hysteresis: no flicker around the threshold', () => {
  const f = new HeadFilter(), s = settings();
  // Closure hovering around 0.5 after a clear blink.
  const vals = [];
  const out = run(f, s, 90, (i) => {
    let blink, ear;
    if (i < 10) { blink = 0.12; ear = 0.31; }          // open
    else if (i < 15) { blink = 0.65; ear = 0.04; }     // closed
    else { const k = i % 2; blink = k ? 0.42 : 0.38; ear = k ? 0.17 : 0.19; }   // half-closed squint
    const r = rawFace({ blinkL: blink, blinkR: blink, earL: ear, earR: ear });
    vals.push(r);
    return r;
  });
  let flips = 0;
  for (let i = 1; i < out.length; i++) if (out[i].blinkL !== out[i - 1].blinkL) flips++;
  assert.ok(flips <= 2, `flips ${flips}`);
});

test('a wink: only one avatar eye closes, mirrored to the other side', () => {
  const s = settings({ tracking: { winks: true, mirror: true } });
  const f = new HeadFilter();
  const out = run(f, s, 30, () => rawFace({ blinkL: 0.6, earL: 0.06, blinkR: 0.15, earR: 0.3 }));
  const p = out.at(-1);
  assert.equal(p.blinkR, true, 'subject left eye -> avatar right eye when mirrored');
  assert.equal(p.blinkL, false);
  s.tracking.mirror = false;
  const g = new HeadFilter();
  const q = run(g, s, 30, () => rawFace({ blinkL: 0.6, earL: 0.06, blinkR: 0.15, earR: 0.3 })).at(-1);
  assert.equal(q.blinkL, true);
  assert.equal(q.blinkR, false);
});

test('winks off: both eyes move together', () => {
  const s = settings({ tracking: { winks: false } });
  const { L, R } = eyeClosures(rawFace({ blinkL: 0.6, earL: 0.06 }), s.tracking);
  assert.equal(L, R);
});

test('turned head: the hidden eye copies the visible one', () => {
  const s = settings({ tracking: { winks: true } });
  // Far eye squashed and reading "closed" while the near eye is open.
  const raw = rawFace({ visL: 0.35, blinkL: 0.7, earL: 0.05, visR: 1, blinkR: 0.12, earR: 0.31 });
  const a = eyeClosures(raw, s.tracking);
  assert.ok(a.L < 0.2 && Math.abs(a.L - a.R) < 1e-12, `L ${a.L} R ${a.R}`);
  s.tracking.stabilizeBlink = false;
  assert.ok(eyeClosures(raw, s.tracking).L > 0.7);
});

test('face lost: holds the pose, then (optionally) returns to centre', () => {
  const s = settings({ tracking: { returnAfter: 1 } });
  const f = new HeadFilter();
  const out = run(f, s, 300, (i) => (i < 60 ? rawFace({ yaw: -0.5 }) : null));
  const at = (ms) => out[Math.round(ms / (1000 / 60))];
  assert.ok(at(1900).headYaw > 0.45, 'held right after loss');
  assert.equal(at(2500).lost, true);
  assert.ok(at(4900).headYaw < 0.15, `returned towards centre: ${at(4900).headYaw}`);
  // Blinks are released while lost.
  assert.equal(at(2500).blinkL, false);
});

test('returnAfter 0 holds forever', () => {
  const s = settings({ tracking: { returnAfter: 0 } });
  const f = new HeadFilter();
  const out = run(f, s, 600, (i) => (i < 60 ? rawFace({ yaw: -0.5 }) : null));
  assert.ok(out.at(-1).headYaw > 0.45);
});

test('turn speed limit caps the per-frame step', () => {
  const s = settings({ tracking: { maxSpeed: 2, responsiveness: 3, smoothing: 0 } });
  const f = new HeadFilter();
  const out = run(f, s, 30, () => rawFace({ yaw: -1.2 }));
  for (let i = 1; i < out.length; i++) assert.ok(Math.abs(out[i].headYaw - out[i - 1].headYaw) <= 2 / 60 + 1e-9);
});

test('NaN measurements never reach the output', () => {
  const s = settings(), f = new HeadFilter();
  const out = run(f, s, 120, (i) => rawFace({ yaw: i % 3 ? 0.2 : NaN, blinkL: NaN, earL: NaN, x: NaN }));
  for (const p of out) for (const k of ['headYaw', 'headPitch', 'headRoll', 'lean']) assert.ok(Number.isFinite(p[k]), `${k} finite`);
});

test('the same tracker sample is only ingested once', () => {
  const s = settings(), f = new HeadFilter();
  const sample = { raw: rawFace({ yaw: -0.3 }), seq: 1, t: 0 };
  f.update(sample, s, 1 / 60, 0);
  const rej = f.rejected;
  for (let i = 1; i < 10; i++) f.update(sample, s, 1 / 60, i * 16);
  assert.equal(f.lastSeq, 1);
  assert.equal(f.rejected, rej);
});

test('reset forgets everything', () => {
  const s = settings(), f = new HeadFilter();
  run(f, s, 60, () => rawFace({ yaw: -0.5 }));
  f.reset();
  assert.equal(f.held, null);
  assert.equal(f.hasFace, false);
});
