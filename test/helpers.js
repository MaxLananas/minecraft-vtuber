// Shared test helpers: deterministic random numbers and synthetic landmarks.
import { DEFAULTS } from '../src/settings.js';

/** Deterministic PRNG (mulberry32). */
export function rng(seed = 1) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Gaussian noise from a uniform PRNG (Box–Muller). */
export function gauss(r) {
  const u = Math.max(1e-12, r()), v = r();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

export function mean(a) { return a.reduce((s, v) => s + v, 0) / a.length; }
export function std(a) { const m = mean(a); return Math.sqrt(mean(a.map((v) => (v - m) ** 2))); }

export const settings = (patch = {}) => {
  const s = DEFAULTS();
  for (const [group, values] of Object.entries(patch)) Object.assign(s[group], values);
  return s;
};

/**
 * A raw face measurement like Tracker.measure() returns, with neutral defaults.
 */
export function rawFace(over = {}) {
  return {
    yaw: 0, pitch: 0, roll: 0, x: 0, y: 0,
    blinkL: 0.12, blinkR: 0.12, earL: 0.31, earR: 0.31, visL: 1, visR: 1,
    jaw: 0.001, lip: 0.003, mouth: 0.002,
    ...over,
  };
}

/**
 * Synthetic face landmarks (478 points) with eyes and lips placed so the eye aspect
 * ratio and lip gap equal the requested values. Image coordinates (0..1).
 */
export function faceLandmarks({ earL = 0.3, earR = 0.3, lip = 0, cx = 0.5, cy = 0.5, scale = 0.1, squashL = 1, squashR = 1 } = {}) {
  const lm = Array.from({ length: 478 }, () => ({ x: cx, y: cy, z: 0 }));
  const eye = (outer, inner, lids, ear, side, squash) => {
    const ex = cx + side * scale * 0.6, w = scale * 0.5 * squash;
    lm[outer] = { x: ex + side * w / 2, y: cy, z: 0 };
    lm[inner] = { x: ex - side * w / 2, y: cy, z: 0 };
    const gap = ear * Math.hypot(lm[outer].x - lm[inner].x, 0);
    lids.forEach(([a, b], k) => {
      const x = ex + (k - 1) * w / 4;
      lm[a] = { x, y: cy - gap / 2, z: 0 };
      lm[b] = { x, y: cy + gap / 2, z: 0 };
    });
  };
  eye(33, 133, [[160, 144], [159, 145], [158, 153]], earR, -1, squashR);
  eye(263, 362, [[385, 380], [386, 374], [387, 373]], earL, +1, squashL);
  const iod = Math.hypot(lm[33].x - lm[263].x, lm[33].y - lm[263].y);
  lm[13] = { x: cx, y: cy + scale - (lip * iod) / 2, z: 0 };
  lm[14] = { x: cx, y: cy + scale + (lip * iod) / 2, z: 0 };
  return lm;
}

/** Pose landmark for tests. */
export const P = (x, y, z = 0, visibility = 0.99) => ({ x, y, z, visibility });

/**
 * A body sample (image + world landmarks) of a person with arms in a given pose.
 * World units are metres, MediaPipe axes (x right in the image, y down, z away).
 * leftArm/rightArm: { elbow: [x,y,z], wrist: [x,y,z] } offsets in metres from the shoulder.
 */
export function bodySample({ seq = 0, t = 0, left, right, vis = 0.99, imageOffset = { x: 0.5, y: 0.5 }, imageScale = 0.5, hands = null } = {}) {
  const world = Array.from({ length: 33 }, () => ({ x: 0, y: 0, z: 0, visibility: vis }));
  const image = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, z: 0, visibility: vis }));
  // Subject's left shoulder (11) is on the image right (camera not mirrored).
  const SH = { 11: [0.165, -0.45, 0], 12: [-0.165, -0.45, 0] };
  const put = (i, p) => {
    world[i] = { x: p[0], y: p[1], z: p[2], visibility: vis };
    image[i] = { x: imageOffset.x + p[0] * imageScale, y: imageOffset.y + (p[1] + 0.45) * imageScale, z: p[2], visibility: vis };
  };
  put(11, SH[11]); put(12, SH[12]);
  const arm = (shoulder, elbow, wrist, pinky, index, spec, side) => {
    const s = SH[shoulder];
    const e = spec?.elbow ?? [0.02 * side, 0.28, 0];
    const w = spec?.wrist ?? [0.03 * side, 0.55, 0];
    put(elbow, [s[0] + e[0], s[1] + e[1], s[2] + e[2]]);
    put(wrist, [s[0] + w[0], s[1] + w[1], s[2] + w[2]]);
    const k = spec?.knuckles ?? [0, 0, -0.04];   // index - pinky, default palm towards body
    put(index, [s[0] + w[0] + k[0] / 2, s[1] + w[1] + 0.06 + k[1] / 2, s[2] + w[2] + k[2] / 2]);
    put(pinky, [s[0] + w[0] - k[0] / 2, s[1] + w[1] + 0.06 - k[1] / 2, s[2] + w[2] - k[2] / 2]);
  };
  arm(11, 13, 15, 17, 19, left, 1);
  arm(12, 14, 16, 18, 20, right, -1);
  return { image, world, seq, t, hands };
}
