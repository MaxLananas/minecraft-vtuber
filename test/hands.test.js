import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assignHands, knuckleLine } from '../src/hands.js';
import { P } from './helpers.js';

const hand = (wx, wy, knuckles = { x: 0.04, y: 0, z: 0 }) => {
  const image = Array.from({ length: 21 }, () => ({ x: wx, y: wy - 0.05, z: 0 }));
  image[0] = { x: wx, y: wy, z: 0 };
  const world = Array.from({ length: 21 }, () => ({ x: 0, y: 0, z: 0 }));
  world[5] = { x: knuckles.x / 2, y: knuckles.y / 2, z: knuckles.z / 2 };
  world[17] = { x: -knuckles.x / 2, y: -knuckles.y / 2, z: -knuckles.z / 2 };
  return { image, world };
};
const result = (hands, labels) => ({
  landmarks: hands.map((h) => h.image),
  worldLandmarks: hands.map((h) => h.world),
  handedness: labels.map((l, i) => [{ categoryName: l, score: 0.9 - i * 0.1 }]),
});
const pose = (lw, rw) => { const p = Array.from({ length: 33 }, () => P(0.5, 0.5)); p[15] = P(...lw); p[16] = P(...rw); return p; };

test('hands are matched to the nearest body wrist', () => {
  const a = hand(0.7, 0.6), b = hand(0.3, 0.6);
  const out = assignHands(result([a, b], ['Left', 'Right']), pose([0.71, 0.61], [0.29, 0.6]));
  assert.equal(out.left.image, a.image);
  assert.equal(out.right.image, b.image);
});

test('position beats a wrong handedness label', () => {
  const a = hand(0.7, 0.6), b = hand(0.3, 0.6);
  // Labels swapped (as happens with mirrored input): position decides.
  const out = assignHands(result([a, b], ['Right', 'Left']), pose([0.7, 0.6], [0.3, 0.6]));
  assert.equal(out.left.image, a.image);
  assert.equal(out.right.image, b.image);
});

test('a single hand far from both wrists is not attached to an arm', () => {
  const out = assignHands(result([hand(0.5, 0.1)], ['Left']), pose([0.8, 0.8], [0.2, 0.8]));
  assert.equal(out.left, null);
  assert.equal(out.right, null);
});

test('without body wrists the label decides', () => {
  const p = pose([0.7, 0.6, 0, 0.1], [0.3, 0.6, 0, 0.1]);   // wrists not visible
  const out = assignHands(result([hand(0.5, 0.5)], ['Right']), p);
  assert.ok(out.right);
  assert.equal(out.left, null);
  const none = assignHands(result([hand(0.5, 0.5)], ['Left']), null);
  assert.ok(none.left);
});

test('both hands near one wrist: only one is taken per side', () => {
  const a = hand(0.7, 0.6), b = hand(0.72, 0.62);
  const out = assignHands(result([a, b], ['Left', 'Left']), pose([0.7, 0.6], [0.2, 0.6]));
  assert.equal(out.left.image, a.image);
  assert.equal(out.right, null, 'the second hand is too far from the right wrist');
});

test('malformed results are ignored', () => {
  assert.deepEqual(assignHands(null, null), { left: null, right: null });
  assert.deepEqual(assignHands({ landmarks: [] }, null), { left: null, right: null });
  assert.deepEqual(assignHands({ landmarks: [[{ x: 0, y: 0 }]], worldLandmarks: [[]] }, null), { left: null, right: null });
});

test('the probe photo: body wrist 16 cm off, hand model wins when within reach', () => {
  // waving-2: pose wrist 16 at (0.28, 0.92), hand wrist at (0.159, 0.765).
  const h = hand(0.159, 0.765);
  const out = assignHands(result([h], ['Right']), pose([0.8, 0.9], [0.28, 0.92]), 4 / 3);
  assert.equal(out.right?.image, h.image);
});

test('knuckleLine: index minus pinky knuckle, null when degenerate', () => {
  const k = knuckleLine(hand(0, 0, { x: 0.05, y: 0.01, z: -0.02 }));
  assert.ok(Math.abs(k.x - 0.05) < 1e-12 && Math.abs(k.y - 0.01) < 1e-12 && Math.abs(k.z + 0.02) < 1e-12);
  assert.equal(knuckleLine(hand(0, 0, { x: 0, y: 0, z: 0 })), null);
  assert.equal(knuckleLine(null), null);
  assert.equal(knuckleLine({ world: null }), null);
});

test('no body wrists and no labels: the side of the picture decides (not input order)', () => {
  const at = (x) => Array.from({ length: 21 }, () => ({ x, y: 0.5, z: 0 }));
  const world = Array.from({ length: 21 }, (_, i) => ({ x: i * 0.01, y: 0, z: 0 }));
  // Hand on the image right first: that's the subject's left hand.
  const res = { landmarks: [at(0.2), at(0.8)], worldLandmarks: [world, world], handedness: [[], []] };
  const out = assignHands(res, null);
  assert.equal(out.left.image[0].x, 0.8);
  assert.equal(out.right.image[0].x, 0.2);
});
