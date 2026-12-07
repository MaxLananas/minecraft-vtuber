import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { PoseInterpolator, readPose, blankPose, easeToIdle } from '../src/remote.js';
import { packPose, backoff } from '../src/sync.js';

const msg = (t, yaw, extra = {}) => ({ type: 'pose', t, headYaw: yaw, headPitch: 0, headRoll: 0, lean: 0, talk: 0, blinkL: false, blinkR: false, mouthLevel: 0, ...extra });

test('readPose validates and clamps', () => {
  assert.equal(readPose(null), null);
  assert.equal(readPose({ t: 'x' }), null);
  const p = readPose({ t: 1, headYaw: 'a', headPitch: 99, mouthLevel: 7, arms: { left: { q: [0, 0, 0], qe: [0, 0, 0, 1], w: 1 } } });
  assert.equal(p.headYaw, 0);
  assert.equal(p.headPitch, Math.PI);
  assert.equal(p.mouthLevel, 2);
  assert.equal(p.arms.left, null, 'malformed quaternion rejected');
  const q = readPose({ t: 1, arms: { left: { q: [0, 0, 0, 2], qe: [0, 0, 0, 1], w: 3, seen: 1 } } });
  assert.ok(Math.abs(q.arms.left.q.length() - 1) < 1e-9, 'normalised');
  assert.equal(q.arms.left.w, 1);
  assert.equal(readPose({ t: 1, arms: { left: { q: [NaN, 0, 0, 1], qe: [0, 0, 0, 1], w: 1 } } }).arms.left, null);
});

test('packPose -> readPose round trip', () => {
  const p = blankPose();
  Object.assign(p, { headYaw: 0.123456, headPitch: -0.2, headRoll: 0.05, lean: 0.01, blinkL: true, mouthLevel: 1, talk: 0.5 });
  p.arms.left.q.setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.7); p.arms.left.w = 0.8; p.arms.left.seen = true;
  p.torso = { yaw: 0.1, roll: -0.05, w: 1 };
  const wire = JSON.parse(JSON.stringify(packPose(p, 1234.56, 9)));
  assert.equal(wire.seq, 9);
  const back = readPose(wire);
  assert.ok(Math.abs(back.headYaw - 0.1235) < 1e-9, 'rounded to 4 decimals');
  assert.equal(back.blinkL, true);
  assert.ok(back.arms.left.q.angleTo(p.arms.left.q) < 1e-3);
  assert.equal(back.arms.left.seen, true);
  assert.ok(Math.abs(back.torso.yaw - 0.1) < 1e-9);
});

test('interpolates between snapshots, rendering slightly in the past', () => {
  const ip = new PoseInterpolator(), out = blankPose();
  // Sender clock = local clock - 1000; network delay 5 ms.
  for (let i = 0; i <= 10; i++) ip.push(msg(i * 16, i * 0.1), 1000 + i * 16 + 5);
  const now = 1000 + 160 + 5;
  ip.sample(now, out);
  const renderT = now - ip.offset - ip.delay;
  assert.ok(Math.abs(out.headYaw - renderT / 160) < 1e-6, `yaw ${out.headYaw} at sender time ${renderT}`);
});

test('uneven arrival still gives evenly spaced output', () => {
  const ip = new PoseInterpolator(), out = blankPose();
  // Sent every 16 ms, arriving in bursts (0, 0, 32 ms jitter).
  const arrivals = [];
  for (let i = 0; i < 60; i++) arrivals.push({ t: i * 16, at: 1000 + Math.ceil((i * 16) / 48) * 48 + 3 });
  const vals = [];
  let k = 0;
  for (let now = 1000; now < 1000 + 900; now += 8) {
    while (k < arrivals.length && arrivals[k].at <= now) { ip.push(msg(arrivals[k].t, arrivals[k].t / 1000), arrivals[k].at); k++; }
    if (ip.sample(now, out) && now > 1200) vals.push(out.headYaw);
  }
  const steps = vals.slice(1).map((v, i) => v - vals[i]);
  const max = Math.max(...steps), min = Math.min(...steps);
  assert.ok(min >= -1e-9, 'never goes backwards');
  assert.ok(max - min < 0.006, `steps vary by ${max - min} (ideal 0.008 each)`);
});

test('out-of-order and duplicate poses are dropped; a restarted sender is accepted', () => {
  const ip = new PoseInterpolator();
  assert.equal(ip.push(msg(100, 0), 0), true);
  assert.equal(ip.push(msg(90, 0), 1), false);
  assert.equal(ip.push(msg(100, 0), 2), false);
  assert.equal(ip.push(msg(116, 0), 3), true);
  assert.equal(ip.push(msg(10, 0), 10000), false, 'small step back: dropped');
  const ip2 = new PoseInterpolator();
  ip2.push(msg(1e6, 0), 0);
  assert.equal(ip2.push(msg(10, 0), 10), true, 'control page reloaded: clock restarted');
  assert.equal(ip2.buf.length, 1);
});

test('buffer stays bounded', () => {
  const ip = new PoseInterpolator(), out = blankPose();
  for (let i = 0; i < 1000; i++) { ip.push(msg(i * 16, 0), i * 16); ip.sample(i * 16, out); }
  assert.ok(ip.buf.length <= 32);
});

test('nothing received: sample returns null; holds the newest when starved', () => {
  const ip = new PoseInterpolator(), out = blankPose();
  assert.equal(ip.sample(0, out), null);
  ip.push(msg(0, 0.5), 0);
  ip.sample(10000, out);
  assert.equal(out.headYaw, 0.5);
  assert.ok(ip.silence(10000) > 9);
});

test('arm weights and missing arms interpolate cleanly', () => {
  const ip = new PoseInterpolator(), out = blankPose();
  const arm = { q: [0, 0, 0, 1], qe: [0, 0, 0, 1], w: 1, seen: true };
  ip.push(msg(0, 0, { arms: { left: arm, right: null } }), 0);
  ip.push(msg(100, 0, { arms: { left: null, right: null } }), 100);
  ip.offset = 0; ip.interval = 1;   // delay -> minimum
  ip.sample(50 + ip.delay, out);
  assert.ok(Math.abs(out.arms.left.w - 0.5) < 1e-9);
  assert.equal(out.arms.right.w, 0);
  assert.ok(out.arms.left.q.toArray().every(Number.isFinite));
});

test('easeToIdle relaxes towards neutral', () => {
  const p = blankPose();
  p.headYaw = 1; p.arms.left.w = 1; p.blinkL = true; p.mouthLevel = 2;
  for (let i = 0; i < 200; i++) easeToIdle(p, 0.05);
  assert.ok(Math.abs(p.headYaw) < 1e-3);
  assert.ok(p.arms.left.w < 1e-3);
  assert.equal(p.blinkL, false);
  assert.equal(p.mouthLevel, 0);
});

test('reconnect backoff grows, is capped and jittered', () => {
  const mid = () => 0.5;
  assert.equal(backoff(0, mid), 500);
  assert.equal(backoff(1, mid), 1000);
  assert.equal(backoff(3, mid), 4000);
  assert.equal(backoff(20, mid), 10000);
  assert.ok(backoff(2, () => 0) < backoff(2, () => 0.999));
});

test('readPose keeps talk in 0..1 (it is an amount, not an angle)', () => {
  const base = { t: 1, headYaw: 0, headPitch: 0, headRoll: 0, lean: 0, blinkL: false, blinkR: false, mouthLevel: 1 };
  assert.equal(readPose({ ...base, talk: 3 }).talk, 1);
  assert.equal(readPose({ ...base, talk: -2 }).talk, 0);
  assert.equal(readPose({ ...base, talk: 0.4 }).talk, 0.4);
  assert.equal(readPose({ ...base, talk: 'x' }).talk, 0);
  // angles still allow the full ±π range
  assert.equal(readPose({ ...base, headYaw: 3 }).headYaw, 3);
});
