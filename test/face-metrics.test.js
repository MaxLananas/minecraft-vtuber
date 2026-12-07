import { test } from 'node:test';
import assert from 'node:assert/strict';
import { eyeAspect, faceMetrics, eyeClosure, mouthOpenness, EYES } from '../src/face-metrics.js';
import { faceLandmarks } from './helpers.js';

const near = (a, b, eps = 1e-6) => Math.abs(a - b) < eps;

test('eyeAspect measures the synthetic eye exactly', () => {
  const lm = faceLandmarks({ earL: 0.31, earR: 0.12 });
  assert.ok(near(eyeAspect(lm, EYES.left, 1, 1), 0.31, 1e-9));
  const m = faceMetrics(lm, 480, 480);
  assert.ok(near(m.earL, 0.31, 1e-9), `earL ${m.earL}`);
  assert.ok(near(m.earR, 0.12, 1e-9), `earR ${m.earR}`);
});

test('eyeAspect returns NaN for a degenerate eye instead of Infinity', () => {
  const lm = faceLandmarks();
  lm[33] = { ...lm[133] };
  assert.ok(Number.isNaN(eyeAspect(lm, EYES.right, 1, 1)));
});

test('faceMetrics: eye visibility drops for the far eye of a turned head', () => {
  const m = faceMetrics(faceLandmarks({ squashL: 0.4 }), 1, 1);
  assert.ok(near(m.visR, 1));
  assert.ok(near(m.visL, 0.4, 1e-9), `visL ${m.visL}`);
});

test('faceMetrics: lip gap is normalised by the eye-corner distance', () => {
  const m = faceMetrics(faceLandmarks({ lip: 0.3 }), 1, 1);
  assert.ok(near(m.lip, 0.3, 1e-9), `lip ${m.lip}`);
  // Same face, twice as big on screen: same value.
  const big = faceMetrics(faceLandmarks({ lip: 0.3, scale: 0.2 }), 1, 1);
  assert.ok(near(big.lip, 0.3, 1e-9));
});

test('faceMetrics: rejects missing or short landmark lists and bad sizes', () => {
  assert.equal(faceMetrics(null, 1, 1), null);
  assert.equal(faceMetrics([], 1, 1), null);
  assert.equal(faceMetrics(faceLandmarks(), 0, 1), null);
  assert.equal(faceMetrics(faceLandmarks(), NaN, 1), null);
});

// Values measured with MediaPipe on the test photos (see README "How tracking works").
const PHOTOS = {
  neutral: [{ blink: 0.11, ear: 0.34 }, { blink: 0.18, ear: 0.31 }],
  closed: [{ blink: 0.54, ear: 0.09 }, { blink: 0.68, ear: 0.03 }, { blink: 0.55, ear: 0.15 }],
  winkClosed: [{ blink: 0.49, ear: 0.10 }, { blink: 0.67, ear: 0.06 }],
  winkOpen: [{ blink: 0.30, ear: 0.24 }, { blink: 0.10, ear: 0.26 }],
};

test('eyeClosure (fused) separates open and closed eyes on real measurements', () => {
  const th = 0.5, off = th - 0.12;
  for (const v of PHOTOS.neutral) assert.ok(eyeClosure(v.blink, v.ear) < off, `neutral ${JSON.stringify(v)} -> ${eyeClosure(v.blink, v.ear)}`);
  for (const v of PHOTOS.winkOpen) assert.ok(eyeClosure(v.blink, v.ear) < off, `open eye of a wink ${JSON.stringify(v)} -> ${eyeClosure(v.blink, v.ear)}`);
  for (const v of PHOTOS.closed) assert.ok(eyeClosure(v.blink, v.ear) > th + 0.1, `closed ${JSON.stringify(v)} -> ${eyeClosure(v.blink, v.ear)}`);
  for (const v of PHOTOS.winkClosed) assert.ok(eyeClosure(v.blink, v.ear) > th + 0.1, `winking eye ${JSON.stringify(v)} -> ${eyeClosure(v.blink, v.ear)}`);
});

test('eyeClosure: the old model-only threshold missed the wink that fusion catches', () => {
  // eyeBlinkLeft 0.49 was below the old default (0.45 + margin needed); fused clearly closed.
  const v = PHOTOS.winkClosed[0];
  assert.ok(eyeClosure(v.blink, v.ear, { method: 'model' }) < eyeClosure(v.blink, v.ear, { method: 'fused' }));
});

test('eyeClosure: calibration makes naturally narrow eyes read as open', () => {
  const narrow = { blink: 0.2, ear: 0.2 };
  const uncal = eyeClosure(narrow.blink, narrow.ear);
  const cal = eyeClosure(narrow.blink, narrow.ear, { openEar: 0.21, openBlink: 0.2 });
  assert.ok(cal < 0.1, `calibrated ${cal}`);
  assert.ok(uncal > cal);
});

test('eyeClosure: methods and missing inputs', () => {
  assert.equal(eyeClosure(NaN, NaN), 0);
  assert.ok(eyeClosure(0.9, NaN) > 0.9, 'model only when the shape is missing');
  assert.ok(eyeClosure(NaN, 0.02) > 0.9, 'shape only when the model is missing');
  assert.ok(eyeClosure(0.9, 0.3, { method: 'shape' }) < 0.05);
  assert.ok(eyeClosure(0.9, 0.3, { method: 'model' }) > 0.95);
  for (const b of [-1, 0, 0.5, 2]) for (const e of [-1, 0, 0.3, 5]) {
    const c = eyeClosure(b, e);
    assert.ok(c >= 0 && c <= 1, `in range for ${b}, ${e}`);
  }
});

test('mouthOpenness: closed, talking and wide open', () => {
  const closed = mouthOpenness(0.001, 0.003);
  const talking = mouthOpenness(0.08, 0.12);    // jawOpen barely moves while talking
  const surprised = mouthOpenness(0.57, 0.26);
  assert.ok(closed < 0.02, `closed ${closed}`);
  assert.ok(talking > 0.15, `small speech openings register: ${talking}`);
  assert.ok(mouthOpenness(0.08, 0.12, 1, 'jaw') < 0.15, 'jaw alone would have missed it');
  assert.ok(surprised > 0.45, `surprised ${surprised}`);
});

test('mouthOpenness: lip gap trusted less on a turned head', () => {
  const front = mouthOpenness(0.05, 0.3, 1);
  const turned = mouthOpenness(0.05, 0.3, 0.35);
  assert.ok(near(turned, 0.05), 'far turned: jaw only');
  assert.ok(front > turned);
  assert.equal(mouthOpenness(NaN, NaN), 0);
  assert.equal(mouthOpenness(0.4, NaN), 0.4);
});
