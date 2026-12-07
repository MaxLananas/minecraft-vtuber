import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OneEuro, OneEuroPoint, Hysteresis, Confirm, RunningMean, smoothingToCutoff, lowpassAlpha, approach, clamp, lerp, smoothstep } from '../src/filters.js';
import { rng, std } from './helpers.js';

test('clamp / lerp / smoothstep', () => {
  assert.equal(clamp(5, 0, 1), 1);
  assert.equal(clamp(-5, 0, 1), 0);
  assert.equal(clamp(0.3, 0, 1), 0.3);
  assert.equal(lerp(2, 4, 0.5), 3);
  assert.equal(smoothstep(0, 1, -1), 0);
  assert.equal(smoothstep(0, 1, 2), 1);
  assert.equal(smoothstep(0, 1, 0.5), 0.5);
});

test('smoothingToCutoff: more smoothing = lower cutoff, never zero', () => {
  let prev = Infinity;
  for (let s = 0; s <= 1; s += 0.05) {
    const c = smoothingToCutoff(s);
    assert.ok(c < prev, `cutoff decreases at ${s}`);
    assert.ok(c > 0.1);
    prev = c;
  }
  assert.ok(Number.isFinite(smoothingToCutoff(NaN)));
  assert.ok(Number.isFinite(smoothingToCutoff('x')));
});

test('lowpassAlpha is in (0, 1] and grows with dt', () => {
  assert.ok(lowpassAlpha(1, 0.001) < lowpassAlpha(1, 0.1));
  assert.ok(lowpassAlpha(1, 1000) <= 1);
  assert.ok(lowpassAlpha(1, 0.016) > 0);
});

test('approach: frame-rate independent', () => {
  // Two 8 ms steps cover the same ground as one 16 ms step.
  const one = approach(0.016, 10);
  const half = approach(0.008, 10);
  assert.ok(Math.abs(1 - (1 - half) ** 2 - one) < 1e-12);
  assert.equal(approach(-1, 10), 0);
});

test('OneEuro: constant input passes through exactly', () => {
  const f = new OneEuro(1, 0.5);
  for (let i = 0; i < 100; i++) assert.equal(f.filter(0.7, i / 30), 0.7);
});

test('OneEuro: removes most jitter at rest', () => {
  const r = rng(1);
  const f = new OneEuro(0.5, 1);
  const raw = [], out = [];
  for (let i = 0; i < 600; i++) {
    const x = (r() - 0.5) * 0.02;
    raw.push(x); out.push(f.filter(x, i / 30));
  }
  assert.ok(std(out.slice(60)) < std(raw.slice(60)) * 0.35, `jitter ${std(out.slice(60))} vs ${std(raw.slice(60))}`);
});

test('OneEuro: beta reduces lag on fast motion', () => {
  const lagFor = (beta) => {
    const f = new OneEuro(0.5, beta);
    let y = 0;
    for (let i = 0; i <= 30; i++) y = f.filter(i * 0.05, i / 30);   // 1.5 rad/s ramp for 1 s
    return 1.5 - y;
  };
  const slow = lagFor(0), fast = lagFor(4);
  assert.ok(fast < slow * 0.5, `lag with beta ${fast} vs without ${slow}`);
  assert.ok(fast < 0.15);
});

test('OneEuro: ignores NaN/Infinity and non-increasing time', () => {
  const f = new OneEuro(1, 0);
  f.filter(1, 0);
  assert.equal(f.filter(NaN, 0.03), 1);
  assert.equal(f.filter(Infinity, 0.06), 1);
  const y = f.filter(2, 0.09);
  assert.ok(y > 1 && y < 2);
  assert.equal(f.filter(5, 0.09), y, 'same timestamp returns the previous output');
  assert.equal(f.filter(5, 0.01), y, 'time going backwards returns the previous output');
});

test('OneEuro: restarts after a gap instead of easing from stale data', () => {
  const f = new OneEuro(0.5, 0, 1, 0.5);
  f.filter(0, 0);
  f.filter(0, 0.033);
  assert.equal(f.filter(1, 2), 1, 'after a 2 s gap the first value is taken as-is');
});

test('OneEuro: first value with NaN start does not poison the state', () => {
  const f = new OneEuro();
  assert.ok(Number.isNaN(f.filter(NaN, 0)), 'nothing to return yet: NaN, not a made-up 0');
  assert.equal(f.value, null, 'state untouched');
  assert.equal(f.filter(3, 0.1), 3, 'the first finite value starts the filter');
});

test('OneEuroPoint filters x, y, z independently', () => {
  const f = new OneEuroPoint(1, 0);
  const a = f.filter({ x: 1, y: 2, z: 3 }, 0);
  assert.deepEqual([a.x, a.y, a.z], [1, 2, 3]);
  const b = f.filter({ x: 2, y: 2, z: 3 }, 0.033);
  assert.ok(b.x > 1 && b.x < 2);
  assert.equal(b.y, 2);
  assert.equal(b.z, 3);
});

test('Hysteresis: switches on above on, off only below off', () => {
  const h = new Hysteresis(0.5, 0.38);
  assert.equal(h.update(0.45), false);
  assert.equal(h.update(0.51), true);
  assert.equal(h.update(0.42), true, 'stays on between the thresholds');
  assert.equal(h.update(0.37), false);
  assert.equal(h.update(0.49), false);
  // off can never exceed on
  h.set(0.3, 0.6);
  assert.equal(h.off, 0.3);
});

test('Hysteresis: NaN keeps the current state', () => {
  const h = new Hysteresis(0.5, 0.4);
  h.update(0.9);
  assert.equal(h.update(NaN), true);
});

test('Confirm: needs N agreeing frames to change', () => {
  const c = new Confirm(2, 3);
  assert.equal(c.update(true), false);
  assert.equal(c.update(true), true);
  assert.equal(c.update(false), true);
  assert.equal(c.update(false), true);
  assert.equal(c.update(true), true, 'a single good frame resets the countdown');
  assert.equal(c.update(false), true);
  assert.equal(c.update(false), true);
  assert.equal(c.update(false), false);
  c.reset(true);
  assert.equal(c.state, true);
});

test('RunningMean: exact mean for the first samples, then exponential', () => {
  const m = new RunningMean(0.1);
  m.push(1); m.push(3);
  assert.equal(m.mean, 2);
  assert.equal(m.count, 2);
  for (let i = 0; i < 200; i++) m.push(10);
  assert.ok(Math.abs(m.mean - 10) < 0.01);
  m.push(NaN);
  assert.ok(Number.isFinite(m.mean));
});
