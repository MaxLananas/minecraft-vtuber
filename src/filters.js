// Small signal-processing helpers shared by the face, body and hand trackers.
// Everything here is pure (no DOM, no three.js) so it can be unit tested in Node.

export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smoothstep = (e0, e1, x) => {
  if (e1 === e0) return x < e0 ? 0 : 1;   // a step, instead of 0/0 = NaN
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

/**
 * The UI's "smoothing" slider (0 = raw … 0.95 = very smooth) as a 1€ filter minimum
 * cutoff in Hz. 0 → ~10 Hz (barely filtered), 0.6 → ~1.8 Hz, 0.95 → ~0.2 Hz.
 */
export const smoothingToCutoff = (s) => 10 * (1 - clamp(Number(s) || 0, 0, 0.97)) ** 2 + 0.2;

/** Exponential smoothing factor for a first-order low-pass at `cutoff` Hz over `dt` seconds. */
export function lowpassAlpha(cutoff, dt) {
  if (!(dt > 0)) return 0;
  const tau = 1 / (2 * Math.PI * cutoff);
  return 1 / (1 + tau / dt);
}

/**
 * 1€ filter (Casiez, Roussel & Vogel, CHI 2012): a low-pass whose cutoff rises with
 * the signal's speed. Still → heavy smoothing (no jitter); moving fast → light smoothing
 * (no lag). Tuning: lower minCutoff if it jitters at rest, raise beta if it lags on
 * fast moves. Timestamps are in seconds.
 *
 * Robustness: NaN/Infinity samples are ignored, a repeated or backwards timestamp
 * returns the previous output instead of dividing by zero, and a long gap restarts
 * the filter so it doesn't glide in from a stale value.
 */
export class OneEuro {
  constructor(minCutoff = 1, beta = 0, dCutoff = 1, maxGap = 0.5, deadband = 0) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
    this.maxGap = maxGap;
    // Speeds below this (units/s) count as "still". Measurement noise has a speed too,
    // and without a deadband it keeps opening the filter while you hold still.
    this.deadband = deadband;
    this.reset();
  }

  reset() { this.x = null; this.dx = 0; this.t = null; }

  setParams(minCutoff, beta) { this.minCutoff = Math.max(1e-3, minCutoff); this.beta = Math.max(0, beta); return this; }

  get value() { return this.x; }

  filter(x, t) {
    if (!Number.isFinite(x) || !Number.isFinite(t)) return this.x ?? x;
    if (this.x === null) { this.x = x; this.dx = 0; this.t = t; return x; }
    const dt = t - this.t;
    if (!(dt > 0)) return this.x;
    if (dt > this.maxGap) { this.x = x; this.dx = 0; this.t = t; return x; }
    this.t = t;
    const rawDx = (x - this.x) / dt;
    this.dx += lowpassAlpha(this.dCutoff, dt) * (rawDx - this.dx);
    const cutoff = this.minCutoff + this.beta * Math.max(0, Math.abs(this.dx) - this.deadband);
    this.x += lowpassAlpha(cutoff, dt) * (x - this.x);
    return this.x;
  }
}

/** 1€ filter over an {x, y, z} point (each axis filtered independently). */
export class OneEuroPoint {
  constructor(minCutoff = 1, beta = 0, dCutoff = 1, maxGap = 0.5, deadband = 0) {
    this.f = [0, 1, 2].map(() => new OneEuro(minCutoff, beta, dCutoff, maxGap, deadband));
    this.out = { x: 0, y: 0, z: 0 };
  }
  reset() { for (const f of this.f) f.reset(); }
  setParams(minCutoff, beta) { for (const f of this.f) f.setParams(minCutoff, beta); return this; }
  filter(p, t) {
    this.out.x = this.f[0].filter(p.x, t);
    this.out.y = this.f[1].filter(p.y, t);
    this.out.z = this.f[2].filter(p.z, t);
    return this.out;
  }
}

/**
 * Two-threshold switch: turns on above `on`, only turns off again below `off`.
 * Stops a value hovering around a single threshold from flickering.
 */
export class Hysteresis {
  constructor(on, off, state = false) { this.on = on; this.off = off; this.state = state; }
  set(on, off) { this.on = on; this.off = Math.min(on, off); return this; }
  update(v) {
    if (!Number.isFinite(v)) return this.state;
    if (this.state ? v < this.off : v >= this.on) this.state = !this.state;
    return this.state;
  }
}

/**
 * A boolean that only changes after the input has agreed for `onFrames` (to turn on)
 * or `offFrames` (to turn off) consecutive updates. Rejects one-frame glitches.
 */
export class Confirm {
  constructor(onFrames = 2, offFrames = 2, state = false) { this.onFrames = onFrames; this.offFrames = offFrames; this.state = state; this.count = 0; }
  reset(state = false) { this.state = state; this.count = 0; }
  update(v) {
    if (!!v === this.state) { this.count = 0; return this.state; }
    this.count++;
    if (this.count >= (v ? this.onFrames : this.offFrames)) { this.state = !!v; this.count = 0; }
    return this.state;
  }
}

/** Exponential moving average that also counts its samples (for "is it warmed up yet"). */
export class RunningMean {
  constructor(rate = 0.1) { this.rate = rate; this.reset(); }
  reset() { this.mean = 0; this.count = 0; }
  push(v) {
    if (!Number.isFinite(v)) return this.mean;
    this.count++;
    // Plain average for the first samples, then exponential.
    const k = Math.max(this.rate, 1 / this.count);
    this.mean += (v - this.mean) * k;
    return this.mean;
  }
}

/** Frame-rate independent exponential approach: fraction to move this frame for a given rate (1/s). */
export const approach = (dt, rate) => 1 - Math.exp(-Math.max(0, dt) * rate);
