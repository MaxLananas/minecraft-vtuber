// Raw face measurements -> smoothed head pose, blinks and the "face lost" behaviour.
//
// Two stages:
//  1. Measurement (once per tracked webcam frame, using the frame's own timestamp):
//     outlier rejection, then a 1€ filter (no jitter while still, little lag on fast
//     turns), then blink detection with hysteresis.
//  2. Display (every rendered frame): eases towards the filtered pose with a speed
//     limit. This also turns 30 fps tracking into smooth 60/144 fps motion.
import { OneEuro, Hysteresis, smoothingToCutoff, clamp, approach } from './filters.js';
import { eyeClosure } from './face-metrics.js';

const KEYS = ['headYaw', 'headPitch', 'headRoll', 'lean'];
const LIMITS = { headYaw: 1.3, headPitch: 0.9, headRoll: 0.8, lean: 0.35 };
// Larger than any real head movement between two webcam frames (rad).
const JUMP = 0.6;

/** Raw measurement -> target head angles in avatar space (before filtering). */
export function headTarget(raw, tr) {
  const n = tr.neutral, k = tr.headSensitivity, m = tr.mirror ? -1 : 1;
  return {
    headYaw: clamp((raw.yaw - n.yaw) * k * m, -LIMITS.headYaw, LIMITS.headYaw),
    headPitch: clamp((raw.pitch - n.pitch) * k * (tr.pitchInvert ? -1 : 1), -LIMITS.headPitch, LIMITS.headPitch),
    headRoll: clamp((raw.roll - n.roll) * k * m, -LIMITS.headRoll, LIMITS.headRoll),
    lean: clamp(-(raw.x - n.x) * 0.012 * tr.lean * m, -LIMITS.lean, LIMITS.lean),
  };
}

/**
 * Both eyes' closure (subject's own left/right), with the hidden-eye fix: when the
 * head is turned far enough that one eye is mostly hidden, its reading is unreliable
 * (it usually reads as closed), so it copies the visible eye. Same idea as
 * Kalidokit's stabilizeBlink, but measured from the eyes' on-screen width instead of
 * a fixed head angle.
 */
/** An eye seen at less than this fraction of its calibrated width counts as hidden. */
export const HIDDEN_EYE = 0.6;
/** Gap between the blink "close" and "open again" thresholds (hysteresis). */
export const BLINK_HYSTERESIS = 0.12;
/** Where the head goes when it re-centres after the face was lost. */
const CENTRE = Object.freeze({ headYaw: 0, headPitch: 0, headRoll: 0, lean: 0 });

export function eyeClosures(raw, tr) {
  const n = tr.neutral;
  const method = tr.blinkMethod;
  let L = eyeClosure(raw.blinkL, raw.earL, { method, openEar: n.earL, openBlink: n.blinkL });
  let R = eyeClosure(raw.blinkR, raw.earR, { method, openEar: n.earR, openBlink: n.blinkR });
  if (tr.stabilizeBlink && Number.isFinite(raw.visL) && Number.isFinite(raw.visR) && Math.min(raw.visL, raw.visR) < HIDDEN_EYE) {
    // The less visible eye copies the more visible one (ties: the left copies the right).
    if (raw.visL <= raw.visR) L = R; else R = L;
  }
  if (!tr.winks) L = R = (L + R) / 2;
  return { L, R };
}

export class HeadFilter {
  constructor() {
    this.pose = {
      headYaw: 0, headPitch: 0, headRoll: 0, lean: 0,
      blinkL: false, blinkR: false, eyeL: 0, eyeR: 0,
      mouthLevel: 0, talk: 0, t: 0, lost: false,
    };
    this.filters = Object.fromEntries(KEYS.map((k) => [k, new OneEuro(1, 0, 1, 0.5, 0.15)]));
    this.blinkL = new Hysteresis(0.5, 0.5 - BLINK_HYSTERESIS);
    this.blinkR = new Hysteresis(0.5, 0.5 - BLINK_HYSTERESIS);
    this.reset();
  }

  /** Forget the held pose (e.g. when the webcam is switched off). */
  reset() {
    this.held = null;        // last good filtered pose, kept while the face is lost
    this.hasFace = false;
    this.lostSince = 0;
    this.lastRaw = null; this.lastRawT = 0; this.suspect = 0; this.lastSeq = -1;
    for (const f of Object.values(this.filters)) f.reset();
    this.blinkL.state = this.blinkR.state = false;
    this.rejected = 0;       // count of rejected outliers (shown in diagnostics)
  }

  /**
   * sample: { raw, seq, t } from the tracker (t in seconds), or null when not tracking.
   * dt: seconds since the last rendered frame; now: performance.now() in ms.
   */
  update(sample, settings, dt, now) {
    const tr = settings.tracking;
    const p = this.pose;
    p.t += dt;

    if (!sample) {
      if (this.hasFace) this.lose(now);
    } else if (sample.seq !== this.lastSeq) {
      this.lastSeq = sample.seq;
      this.ingest(sample.raw, sample.t, tr, now);
    }

    let target, returning = false;
    if (this.hasFace) {
      target = this.held;
      p.lost = false;
    } else {
      p.lost = !!this.held;
      p.blinkL = p.blinkR = false;
      p.eyeL = p.eyeR = 0;
      const ret = tr.returnAfter;
      if (this.held && (ret <= 0 || now - this.lostSince < ret * 1000)) target = this.held;
      else { target = CENTRE; returning = !!this.held; }
    }

    // Display stage: fast ease (smooths 30 fps steps) + turn-speed limit.
    const a = approach(dt, returning ? 2 : 30);
    const maxStep = tr.maxSpeed * dt;
    for (const key of KEYS) {
      const step = (target[key] - p[key]) * a;
      const lim = key === 'lean' ? maxStep * 0.5 : maxStep;
      p[key] += clamp(step, -lim, lim);
    }
    return p;
  }

  lose(now) {
    this.hasFace = false;
    if (!this.lostSince) this.lostSince = now;
  }

  /** One new tracker measurement. */
  ingest(raw, t, tr, now) {
    if (!raw) { this.lose(now); return; }
    // A frame without a usable head angle is skipped (not "lost": the face is there).
    if (!Number.isFinite(raw.yaw) || !Number.isFinite(raw.pitch) || !Number.isFinite(raw.roll)) { this.rejected++; return; }
    if (!Number.isFinite(t)) t = now / 1000;

    // At extreme angles MediaPipe sometimes returns one or two wildly wrong poses just
    // before losing the face. Ignore sudden jumps unless they persist for 3 frames.
    const prev = this.lastRaw;
    const jump = prev && now - this.lastRawT < 400 &&
      Math.max(Math.abs(raw.yaw - prev.yaw), Math.abs(raw.pitch - prev.pitch), Math.abs(raw.roll - prev.roll)) > JUMP;
    if (jump && this.suspect < 3) { this.suspect++; this.rejected++; return; }
    this.suspect = 0; this.lastRaw = raw; this.lastRawT = now;

    const target = headTarget(raw, tr);
    const cutoff = smoothingToCutoff(tr.smoothing), beta = 4 * tr.responsiveness;
    const held = {};
    for (const key of KEYS) {
      const v = this.filters[key].setParams(cutoff, beta).filter(target[key], t);
      held[key] = Number.isFinite(v) ? v : (this.held?.[key] ?? 0);   // e.g. lean when x is missing
    }
    this.held = held;
    this.hasFace = true;
    this.lostSince = 0;

    // Blinks: no smoothing (a blink lasts ~150 ms), but two thresholds so a value
    // hovering at the threshold doesn't flicker. Mirror swaps which avatar eye responds.
    const th = tr.blinkThreshold, off = Math.max(0.05, th - BLINK_HYSTERESIS);
    const { L, R } = eyeClosures(raw, tr);
    let bl = this.blinkL.set(th, off).update(L), br = this.blinkR.set(th, off).update(R);
    let eL = L, eR = R;
    if (tr.mirror) { [bl, br] = [br, bl]; [eL, eR] = [eR, eL]; }
    this.pose.blinkL = bl; this.pose.blinkR = br;
    this.pose.eyeL = eL; this.pose.eyeR = eR;
  }
}
