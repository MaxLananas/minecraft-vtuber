// The OBS overlay side: smooth playback of the poses streamed by the control page.
//
// Poses arrive over a WebSocket ~60 times a second, but never perfectly evenly (the
// control page's frame timing, the browser, OBS's own frame clock). Showing each one
// the moment it arrives makes motion stutter. Instead the overlay keeps a short buffer
// and renders slightly in the past, interpolating between the two poses around that
// moment (the "snapshot interpolation" used by network games).
//
// If the control page goes quiet (closed, crashed, laptop asleep) the model eases back
// to its idle pose instead of freezing mid-gesture.
import * as THREE from 'three';
import { clamp, lerp } from './filters.js';

const ANGLES = ['headYaw', 'headPitch', 'headRoll', 'lean'];
// Every numeric field that is interpolated between snapshots.
const NUM = [...ANGLES, 'talk'];
const MAX_BUFFER = 32;

function readArm(src) {
  if (!src || !Array.isArray(src.q) || !Array.isArray(src.qe) || src.q.length !== 4 || src.qe.length !== 4) return null;
  if (![...src.q, ...src.qe, src.w].every(Number.isFinite)) return null;
  return { q: new THREE.Quaternion().fromArray(src.q).normalize(), qe: new THREE.Quaternion().fromArray(src.qe).normalize(), w: clamp(src.w, 0, 1), seen: !!src.seen };
}

/** Validate a received pose message into a snapshot, or null if it's malformed. */
export function readPose(m) {
  if (!m || typeof m !== 'object' || !Number.isFinite(m.t)) return null;
  const s = { t: m.t, blinkL: !!m.blinkL, blinkR: !!m.blinkR, mouthLevel: clamp(m.mouthLevel | 0, 0, 2) };
  for (const k of ANGLES) { const v = Number(m[k]); s[k] = Number.isFinite(v) ? clamp(v, -Math.PI, Math.PI) : 0; }
  // `talk` is a 0..1 mouth-open amount, not an angle.
  const talk = Number(m.talk);
  s.talk = Number.isFinite(talk) ? clamp(talk, 0, 1) : 0;
  s.arms = { left: readArm(m.arms?.left), right: readArm(m.arms?.right) };
  const tr = m.torso;
  s.torso = tr && [tr.yaw, tr.roll, tr.w].every(Number.isFinite) ? { yaw: clamp(tr.yaw, -1, 1), roll: clamp(tr.roll, -1, 1), w: clamp(tr.w, 0, 1) } : null;
  return s;
}

export class PoseInterpolator {
  constructor() {
    this.buf = [];
    this.offset = null;       // local clock - sender clock (ms), lowest seen = least delayed
    this.interval = 16;       // average time between poses (ms)
    this.lastLocal = -Infinity;
    this.lastRemote = null;
    this.late = 0;            // recent worst lateness (ms)
  }

  /** Add a pose message received at local time `now` (ms). Returns false if rejected. */
  push(msg, now) {
    const s = readPose(msg);
    if (!s) return false;
    const last = this.buf[this.buf.length - 1];
    if (last && s.t <= last.t) {
      // Older or duplicate (or the control page restarted with a fresh clock).
      if (last.t - s.t < 5000) return false;
      this.buf.length = 0; this.offset = null; this.late = 0;
    }
    const off = now - s.t;
    // Track the minimum delay, drifting up slowly so clock drift can't wedge it.
    this.offset = this.offset === null ? off : Math.min(off, this.offset + 0.002 * Math.max(0, now - this.lastLocal));
    // How late poses arrive compared with the fastest one (network/tab jitter):
    // a peak that decays over a few seconds, so one hiccup doesn't add delay forever.
    this.late = Math.max(off - this.offset, this.late * Math.exp(-Math.max(0, now - this.lastLocal) / 3000));
    if (last) this.interval += (clamp(s.t - last.t, 1, 200) - this.interval) * 0.05;
    this.lastLocal = now;
    this.buf.push(s);
    if (this.buf.length > MAX_BUFFER) this.buf.shift();
    return true;
  }

  /**
   * Render delay: one pose interval plus the recent worst lateness, so there is almost
   * always a pose on both sides of the render time. On a quiet local connection this is
   * ~20-25 ms; it grows only when poses arrive unevenly.
   */
  get delay() { return clamp(this.interval * 1.2 + this.late * 1.1 + 2, 8, 150); }

  /** Seconds since the last pose arrived. */
  silence(now) { return (now - this.lastLocal) / 1000; }

  /**
   * Interpolated pose at local time `now` into `out` (mutated and returned), or null
   * if nothing has arrived yet.
   */
  sample(now, out) {
    const b = this.buf;
    if (!b.length) return null;
    const t = now - this.offset - this.delay;
    let i = b.length - 1;
    while (i > 0 && b[i - 1].t > t) i--;
    // b[i] is the first snapshot after t (or the oldest one); interpolate from b[i-1].
    let A, B, k;
    if (t >= b[b.length - 1].t) { A = B = b[b.length - 1]; k = 0; }       // ran out: hold the newest (no guessing)
    else if (i === 0) { A = B = b[0]; k = 0; }
    else { A = b[i - 1]; B = b[i]; k = clamp((t - A.t) / Math.max(1e-3, B.t - A.t), 0, 1); }
    for (const key of NUM) out[key] = lerp(A[key], B[key], k);
    const near = k < 0.5 ? A : B;
    out.blinkL = near.blinkL; out.blinkR = near.blinkR; out.mouthLevel = near.mouthLevel;
    for (const side of ['left', 'right']) {
      const a = A.arms[side], c = B.arms[side], d = out.arms[side];
      if (!a && !c) { d.w = 0; d.seen = false; continue; }
      const p = a || c, q = c || a;
      d.q.copy(p.q).slerp(q.q, k);
      d.qe.copy(p.qe).slerp(q.qe, k);
      d.w = lerp(a ? a.w : 0, c ? c.w : 0, k);
      d.seen = near.arms[side]?.seen ?? false;
    }
    const ta = A.torso, tb = B.torso;
    if (ta || tb) {
      const p = ta || tb, q = tb || ta;
      out.torso = out.torso || { yaw: 0, roll: 0, w: 0 };
      out.torso.yaw = lerp(p.yaw, q.yaw, k); out.torso.roll = lerp(p.roll, q.roll, k);
      out.torso.w = lerp(ta ? ta.w : 0, tb ? tb.w : 0, k);
    } else if (out.torso) out.torso.w = 0;
    // Drop snapshots that are fully in the past (keep one before t).
    while (this.buf.length > 2 && this.buf[1].t < t) this.buf.shift();
    return out;
  }
}

/** A blank pose object with all the fields Avatar.update reads. */
export function blankPose() {
  return {
    headYaw: 0, headPitch: 0, headRoll: 0, lean: 0, blinkL: false, blinkR: false, mouthLevel: 0, talk: 0, t: 0,
    arms: { left: { q: new THREE.Quaternion(), qe: new THREE.Quaternion(), w: 0, seen: false }, right: { q: new THREE.Quaternion(), qe: new THREE.Quaternion(), w: 0, seen: false } },
    torso: { yaw: 0, roll: 0, w: 0 },
  };
}

/** Ease a pose towards idle (control page silent). rate: fraction per frame. */
export function easeToIdle(p, a) {
  for (const k of NUM) p[k] += (0 - p[k]) * a;
  p.blinkL = p.blinkR = false; p.mouthLevel = 0;
  for (const side of ['left', 'right']) { p.arms[side].w += (0 - p.arms[side].w) * a; p.arms[side].seen = false; }
  if (p.torso) p.torso.w += (0 - p.torso.w) * a;
}
