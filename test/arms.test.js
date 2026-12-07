import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { ArmFilter, inFrame } from '../src/arms.js';
import { settings, bodySample, rng, gauss } from './helpers.js';

const DOWN = new THREE.Vector3(0, -1, 0);
/** Direction the upper arm points (avatar space) for a filter's displayed arm. */
const upperDir = (arm) => DOWN.clone().applyQuaternion(arm.q);
const foreDir = (arm) => DOWN.clone().applyQuaternion(arm.q.clone().multiply(arm.qe));

function feed(filter, s, n, make, fps = 30) {
  let arms;
  for (let i = 0; i < n; i++) arms = filter.update(make(i, i / fps), s, 1 / fps);
  return arms;
}

test('inFrame', () => {
  assert.ok(inFrame({ x: 0.5, y: 0.5 }));
  assert.ok(!inFrame({ x: 0.5, y: 1.2 }));
  assert.ok(!inFrame(null));
  assert.ok(inFrame({ x: -0.01, y: 0.5 }), 'small margin allowed');
});

test('arms hanging down: tracked, pointing down', () => {
  const f = new ArmFilter(), s = settings({ tracking: { mirror: false } });
  const arms = feed(f, s, 30, (i, t) => bodySample({ seq: i, t }));
  for (const side of ['left', 'right']) {
    assert.equal(arms[side].seen, true, side);
    assert.ok(arms[side].w > 0.9, `${side} weight ${arms[side].w}`);
    assert.ok(upperDir(arms[side]).y < -0.95, `${side} points down`);
  }
});

test('arm raised sideways: upper arm points outwards on the correct avatar side', () => {
  const s = settings({ tracking: { mirror: false } });
  const f = new ArmFilter();
  // Subject's left arm straight out to their left (image right = +x in MediaPipe world).
  const left = { elbow: [0.28, 0, 0], wrist: [0.55, 0, 0] };
  const arms = feed(f, s, 30, (i, t) => bodySample({ seq: i, t, left }));
  const d = upperDir(arms.left);
  assert.ok(d.x > 0.95, `avatar left arm points +x: ${d.toArray()}`);
  // Mirrored: the subject's left arm drives the avatar's right arm, pointing -x.
  const g = new ArmFilter(), m = settings({ tracking: { mirror: true } });
  const arms2 = feed(g, m, 30, (i, t) => bodySample({ seq: i, t, left }));
  assert.ok(upperDir(arms2.right).x < -0.95, `mirrored: ${upperDir(arms2.right).toArray()}`);
});

test('elbow bend: forearm follows the wrist', () => {
  const s = settings({ tracking: { mirror: false } });
  const f = new ArmFilter();
  // Upper arm down, forearm forward (towards the camera: -z in MediaPipe world).
  const left = { elbow: [0, 0.28, 0], wrist: [0, 0.28, -0.27] };
  s.arms.depth = 1;
  const arms = feed(f, s, 30, (i, t) => bodySample({ seq: i, t, left }));
  const fd = foreDir(arms.left);
  assert.ok(fd.z > 0.9, `forearm points towards the camera (+z avatar): ${fd.toArray()}`);
  assert.ok(upperDir(arms.left).y < -0.95);
});

test('arms out of the picture are not tracked even when "visible"', () => {
  const f = new ArmFilter(), s = settings({ tracking: { mirror: false } });
  const arms = feed(f, s, 30, (i, t) => {
    const b = bodySample({ seq: i, t });
    for (const k of [13, 15, 14, 16]) b.image[k] = { ...b.image[k], y: 1.25, visibility: 0.8 };
    return b;
  });
  assert.equal(arms.left.seen, false);
  assert.equal(arms.right.seen, false);
  assert.ok(arms.left.w < 0.05);
});

test('low visibility: idle pose', () => {
  const f = new ArmFilter(), s = settings();
  const arms = feed(f, s, 30, (i, t) => bodySample({ seq: i, t, vis: 0.3 }));
  assert.equal(arms.left.seen, false);
});

test('one bad frame does not make the arm drop out (confirmation)', () => {
  const f = new ArmFilter(), s = settings({ tracking: { mirror: false } });
  const arms = feed(f, s, 40, (i, t) => {
    const b = bodySample({ seq: i, t });
    if (i === 20) for (const k of [13, 15]) b.image[k] = { ...b.image[k], visibility: 0.1 };
    return b;
  });
  assert.equal(arms.left.seen, true);
  assert.ok(arms.left.w > 0.9);
});

test('a mis-detected bone length is rejected', () => {
  const f = new ArmFilter(), s = settings({ tracking: { mirror: false } });
  feed(f, s, 30, (i, t) => bodySample({ seq: i, t }));
  const before = upperDir(f.arms.left).clone();
  // Elbow suddenly far away (2x the upper arm), pointing sideways: a typical glitch.
  const glitch = { elbow: [0.56, 0.05, 0], wrist: [0.58, 0.32, 0] };
  f.update(bodySample({ seq: 100, t: 1.0, left: glitch }), s, 1 / 30);
  assert.equal(f.stats.rejectedBones, 1);
  assert.ok(upperDir(f.arms.left).angleTo(before) < 0.05);
  assert.equal(f.arms.left.seen, true, 'a glitch frame is not counted as "arm missing"');
  // The filter wasn't dragged: the next good frame is exactly where it was.
  f.update(bodySample({ seq: 101, t: 1.033 }), s, 1 / 30);
  assert.ok(Math.abs(f.filtered(13).x - 0.185) < 0.01, `elbow x ${f.filtered(13).x}`);
});

test('a sudden swing must persist before it is believed', () => {
  const f = new ArmFilter(), s = settings({ tracking: { mirror: false } });
  let t = 0, seq = 0;
  const step = (spec) => { seq++; t += 1 / 30; return f.update(bodySample({ seq, t, left: spec }), s, 1 / 30); };
  for (let i = 0; i < 30; i++) step(undefined);
  const up = { elbow: [0, -0.28, 0], wrist: [0, -0.55, 0] };   // straight up: a 180° swing
  step(up);
  assert.ok(f.stats.rejectedSwings >= 1);
  for (let i = 0; i < 20; i++) step(up);
  assert.ok(upperDir(f.arms.left).y > 0.9, 'accepted after persisting');
});

test('hand rotation turns the arm: palm to camera vs palm to body', () => {
  const s = settings({ tracking: { mirror: false }, model: { elbows: false } });
  const frontOf = (arm) => new THREE.Vector3(0, 0, 1).applyQuaternion(arm.q);
  // Default knuckles: index forward of pinky (towards camera): palm faces the body.
  const f = new ArmFilter();
  const a = feed(f, s, 30, (i, t) => bodySample({ seq: i, t }));
  assert.ok(frontOf(a.left).z > 0.9, `rest pose front faces forward: ${frontOf(a.left).toArray()}`);
  // Palm to the camera: knuckle line sideways.
  const g = new ArmFilter();
  const b = feed(g, s, 30, (i, t) => bodySample({ seq: i, t, left: { knuckles: [-0.04, 0, 0] } }));
  assert.ok(Math.abs(frontOf(b.left).z) < 0.3, `turned: ${frontOf(b.left).toArray()}`);
});

test('precise hand tracker overrides the rough body hand points', () => {
  const s = settings({ tracking: { mirror: false } });
  const f = new ArmFilter();
  const world = Array.from({ length: 21 }, () => ({ x: 0, y: 0, z: 0 }));
  world[5] = { x: -0.02, y: 0, z: 0 }; world[17] = { x: 0.02, y: 0, z: 0 };
  const hands = { left: { image: [], world, score: 0.9 }, right: null };
  feed(f, s, 30, (i, t) => bodySample({ seq: i, t, hands }));
  assert.equal(f.arms.left.handSource, 'hand');
  assert.equal(f.arms.right.handSource, 'pose');
});

test('torso: turn and tilt from the shoulder line', () => {
  const s = settings({ tracking: { mirror: false } });
  const f = new ArmFilter();
  // Rotate the shoulders: left shoulder further from the camera (+z) -> body turns.
  feed(f, s, 40, (i, t) => {
    const b = bodySample({ seq: i, t });
    b.world[11] = { ...b.world[11], z: 0.1 };
    b.world[12] = { ...b.world[12], z: -0.1 };
    return b;
  });
  assert.equal(f.torso.seen, true);
  assert.ok(f.torso.w > 0.9);
  // Avatar left shoulder going back = turning towards the avatar's left: yaw < 0? check sign by geometry.
  const expected = Math.atan2(-(-0.2), 0.33);   // atan2(-dz, dx), dz = -(zA - zB)
  assert.ok(Math.abs(f.torso.yaw - expected) < 0.02, `yaw ${f.torso.yaw} vs ${expected}`);
  assert.ok(f.torsoRaw);
});

test('torso calibration subtracts the neutral shoulder line', () => {
  const s = settings({ tracking: { mirror: false } });
  s.tracking.neutral.torsoRoll = 0.1;
  const f = new ArmFilter();
  feed(f, s, 40, (i, t) => bodySample({ seq: i, t }));
  assert.ok(Math.abs(f.torso.roll + 0.1) < 0.01, `roll ${f.torso.roll}`);
});

test('noisy landmarks: displayed arm is steady', () => {
  const r = rng(3), s = settings({ tracking: { mirror: false } });
  const f = new ArmFilter();
  const dirs = [];
  for (let i = 0; i < 300; i++) {
    const b = bodySample({ seq: i, t: i / 30 });
    for (const k of [11, 13, 15]) b.world[k] = { ...b.world[k], x: b.world[k].x + gauss(r) * 0.01, y: b.world[k].y + gauss(r) * 0.01, z: b.world[k].z + gauss(r) * 0.02 };
    f.update(b, s, 1 / 30);
    if (i > 60) dirs.push(upperDir(f.arms.left));
  }
  let maxStep = 0, sum = 0;
  for (let i = 1; i < dirs.length; i++) { const a = dirs[i].angleTo(dirs[i - 1]); maxStep = Math.max(maxStep, a); sum += a; }
  // Raw landmarks with this noise wobble ~0.097 rad per frame on average (0.26 max).
  assert.ok(sum / (dirs.length - 1) < 0.02, `mean frame-to-frame wobble ${sum / (dirs.length - 1)} rad`);
  assert.ok(maxStep < 0.06, `max frame-to-frame wobble ${maxStep} rad`);
});

test('disabled or no body: arms fade to idle, no NaN', () => {
  const s = settings();
  const f = new ArmFilter();
  feed(f, s, 30, (i, t) => bodySample({ seq: i, t }));
  for (let i = 0; i < 60; i++) f.update(null, s, 1 / 30);
  assert.ok(f.arms.left.w < 0.2);
  for (const side of ['left', 'right']) assert.ok(f.arms[side].q.toArray().every(Number.isFinite));
  s.arms.enabled = false;
  f.update(bodySample({ seq: 999, t: 99 }), s, 1 / 30);
  assert.equal(f.arms.left.seen, false);
});

test('NaN landmarks never produce NaN rotations', () => {
  const s = settings({ tracking: { mirror: false } });
  const f = new ArmFilter();
  feed(f, s, 60, (i, t) => {
    const b = bodySample({ seq: i, t });
    if (i % 5 === 0) b.world[13] = { x: NaN, y: NaN, z: NaN, visibility: 0.99 };
    return b;
  });
  for (const side of ['left', 'right']) {
    assert.ok(f.arms[side].q.toArray().every(Number.isFinite), `${side} q`);
    assert.ok(f.arms[side].qe.toArray().every(Number.isFinite), `${side} qe`);
  }
});

test('torso: an edge-on shoulder line counts as not seen (no stale target)', () => {
  const s = settings({ tracking: { mirror: false } });
  const f = new ArmFilter();
  feed(f, s, 40, (i, t) => {
    const b = bodySample({ seq: i, t });
    b.world[11] = { ...b.world[11], z: 0.1 };
    b.world[12] = { ...b.world[12], z: -0.1 };
    return b;
  });
  assert.ok(f.torso.w > 0.9);
  // Now side-on to the camera: the shoulders overlap in x.
  feed(f, s, 60, (i, t) => {
    const b = bodySample({ seq: 100 + i, t: 2 + t });
    b.world[11] = { ...b.world[11], x: 0.01, z: 0.17 };
    b.world[12] = { ...b.world[12], x: -0.01, z: -0.17 };
    return b;
  });
  assert.equal(f.torso.seen, false);
  assert.ok(f.torso.w < 0.1, `body eased back (w ${f.torso.w})`);
});

test('reset() clears the diagnostic counters and filtered landmarks', () => {
  const f = new ArmFilter();
  f.stats.rejectedBones = 3; f.stats.rejectedSwings = 2; f.fw = [{ x: 1 }];
  f.reset();
  assert.deepEqual(f.stats, { rejectedBones: 0, rejectedSwings: 0 });
  assert.equal(f.filtered(0), undefined);
});
