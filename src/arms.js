// Body-pose landmarks -> Minecraft arm rotations and body (torso) turn/tilt.
//
// The arm block's inner face (towards the body when hanging) is the palm. The hand's
// knuckle line (index minus pinky) gives which way the block's front should face:
// palm towards the body -> knuckles forward -> front faces forward (the rest pose);
// palm towards the camera -> knuckles point sideways -> inner face turns to the front.
//
// With elbows: the upper arm points shoulder -> elbow and the forearm bends at a hinge.
// When the arm is fairly straight the whole arm turns with the hand; as the elbow bends,
// the bend decides the upper arm's turn and the hand only twists the forearm.
// Without elbows: the rigid arm points at the wrist (or elbow) and turns with the hand.
//
// Robustness, per tracked frame (body landmarks are noisy and sometimes plain wrong):
//  - 1€ filter on every landmark used, at the tracker's own timestamps
//  - an arm only counts as seen when shoulder, elbow and wrist are confident AND inside
//    the picture (MediaPipe happily reports confident elbows outside the frame), with
//    two thresholds and a 2-frame confirmation so it doesn't flicker
//  - frames where a bone suddenly changes length (a mis-detection) are ignored
//  - a sudden huge swing must persist for 3 frames before it's believed
//  (both checks run on the raw landmarks, so a rejected frame never reaches the filters)
import * as THREE from 'three';
import { OneEuroPoint, Confirm, RunningMean, smoothingToCutoff, smoothstep, clamp, approach } from './filters.js';
import { knuckleLine } from './hands.js';

// MediaPipe pose landmark indices (subject's own left/right).
export const IDX = {
  left:  { shoulder: 11, elbow: 13, wrist: 15, pinky: 17, index: 19, thumb: 21 },
  right: { shoulder: 12, elbow: 14, wrist: 16, pinky: 18, index: 20, thumb: 22 },
};
const USED = [11, 12, 13, 14, 15, 16, 17, 18, 19, 20];
const DOWN = new THREE.Vector3(0, -1, 0);
const FORWARD = new THREE.Vector3(0, 0, 1);   // front of the arm block / knuckle line of a resting hand
const Y_AXIS = new THREE.Vector3(0, 1, 0);

const S = new THREE.Vector3(), E = new THREE.Vector3(), W = new THREE.Vector3();
const _u = new THREE.Vector3(), _f = new THREE.Vector3(), _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3();
const _x = new THREE.Vector3(), _y = new THREE.Vector3(), _z = new THREE.Vector3(), _h = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _qU = new THREE.Quaternion(), _qE = new THREE.Quaternion(), _qT = new THREE.Quaternion(), _qW = new THREE.Quaternion();
const _k = { x: 0, y: 0, z: 0 };

/** Signed angle from a to b around axis (a and b unit, perpendicular to axis). */
const signedAngle = (a, b, axis) => Math.atan2(_c.crossVectors(a, b).dot(axis), a.dot(b));
/** v with its component along unit axis removed, normalised; false if too small. */
const perpTo = (v, axis, out) => { out.copy(v).addScaledVector(axis, -v.dot(axis)); const l = out.length(); if (l < 1e-4) return false; out.divideScalar(l); return true; };

/** Is a normalised image landmark inside the picture (with a small margin)? */
export const inFrame = (p, margin = 0.02) => !!p && p.x > -margin && p.x < 1 + margin && p.y > -margin && p.y < 1 + margin;

// Raised arms (waving) often put the elbow just outside the bottom/side of the picture
// while the shoulder and the wrist are clearly visible. The model's estimate of an
// elbow slightly outside the frame is still usable, so it gets a wider margin.
export const ELBOW_MARGIN = 0.15;

const BONE_MIN = 0.55, BONE_MAX = 1.7;   // allowed bone length vs its running average
const SWING = 1.2;                       // rad: bigger upper-arm swings between two frames are suspicious

function newArm() {
  return {
    q: new THREE.Quaternion(), qe: new THREE.Quaternion(),       // displayed
    qT: new THREE.Quaternion(), qeT: new THREE.Quaternion(),     // latest tracked target
    w: 0, seen: false, confirm: new Confirm(2, 2),
    bendDir: new THREE.Vector3(0, 0, 1), hand: new THREE.Vector3(0, 0, 1), handSeen: false, handSource: null,
    lenU: new RunningMean(0.05), lenF: new RunningMean(0.05), badBones: 0,
    lastU: new THREE.Vector3(0, -1, 0), lastT: -1, suspect: 0, hasTarget: false,
  };
}

export class ArmFilter {
  constructor() {
    // q: upper-arm rotation in avatar (root) space; qe: elbow rotation relative to the upper arm;
    // w: 0 = idle pose, 1 = fully tracked.
    this.arms = { left: newArm(), right: newArm() };
    this.torso = { yaw: 0, roll: 0, w: 0, seen: false, yawT: 0, rollT: 0, confirm: new Confirm(2, 3) };
    this.torsoRaw = null;   // un-calibrated shoulder angles (for Calibrate)
    this.lm = new Map();    // landmark index -> OneEuroPoint
    this.fw = [];           // filtered world landmarks of the latest frame
    this.lastSeq = -1;
    this.stats = { rejectedBones: 0, rejectedSwings: 0 };
  }

  reset() {
    for (const side of ['left', 'right']) this.arms[side] = newArm();
    Object.assign(this.torso, { yaw: 0, roll: 0, w: 0, seen: false, yawT: 0, rollT: 0 });
    this.torso.confirm.reset();
    this.torsoRaw = null;
    for (const f of this.lm.values()) f.reset();
    this.fw = [];
    this.lastSeq = -1;
    this.stats.rejectedBones = this.stats.rejectedSwings = 0;
  }

  /**
   * body: { image, world, seq, t, hands: { left, right } } from the tracker, or null.
   * Returns this.arms (with .left/.right); the body turn is in this.torso.
   */
  update(body, settings, dt) {
    if (!body || !settings.arms.enabled) {
      for (const side of ['left', 'right']) { const a = this.arms[side]; a.seen = false; a.handSeen = false; a.confirm.reset(); }
      this.torso.seen = false; this.torso.confirm.reset();
    } else if (body.seq !== this.lastSeq) {
      this.lastSeq = body.seq;
      this.ingest(body, settings);
    }

    // Display stage: ease towards the tracked targets (smooths 30 fps steps) and fade
    // between idle and tracked so arms entering/leaving the frame don't pop.
    const a = approach(dt, 25);
    for (const side of ['left', 'right']) {
      const arm = this.arms[side];
      if (arm.seen && arm.hasTarget) {
        if (arm.w < 0.01) { arm.q.copy(arm.qT); arm.qe.copy(arm.qeT); }   // first sight: no swing-in from an old pose
        else { arm.q.slerp(arm.qT, a); arm.qe.slerp(arm.qeT, a); }
      }
      const target = arm.seen && arm.hasTarget ? 1 : 0;
      arm.w += (target - arm.w) * approach(dt, target ? 8 : 3);
    }
    const t = this.torso, useTorso = settings.arms.torso && t.seen;
    if (useTorso) { if (t.w < 0.01) { t.yaw = t.yawT; t.roll = t.rollT; } else { t.yaw += (t.yawT - t.yaw) * a; t.roll += (t.rollT - t.roll) * a; } }
    t.w += ((useTorso ? 1 : 0) - t.w) * approach(dt, useTorso ? 6 : 2);
    return this.arms;
  }

  /** Filtered world position of landmark i in the latest frame (diagnostics and tests). */
  filtered(i) { return this.fw[i]; }

  ingest(body, settings) {
    const s = settings.arms, mirror = settings.tracking.mirror, elbows = settings.model.elbows;
    const { image, world, t } = body;
    if (!image || !world) {
      for (const side of ['left', 'right']) { const a = this.arms[side]; a.seen = a.confirm.update(false); }
      this.torso.seen = this.torso.confirm.update(false);
      return;
    }
    const vis = (i) => image[i]?.visibility ?? 0;
    const finite = (p) => !!p && Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z);

    // MediaPipe world space: x right (in the image), y down, z away from camera.
    // Avatar space: y up, z towards the camera. Mirroring flips x and swaps sides.
    // Arm reach uses damped depth (it's the noisiest axis); hand rotation uses true depth.
    const vec = (lm, out, depth = s.depth) => out.set(lm.x * (mirror ? -1 : 1), -lm.y, -lm.z * depth);
    const offsetDeg = THREE.MathUtils.degToRad(s.twistOffset || 0);

    // 1. Which arms are usable this frame, judged on the RAW landmarks: confident,
    //    inside the picture, and with plausible bone lengths. A glitch is caught here,
    //    before it reaches (and drags) the smoothing filters.
    const plan = {};
    const skip = new Set();
    for (const side of ['left', 'right']) {
      const arm = this.arms[side];
      const srcSide = mirror ? (side === 'left' ? 'right' : 'left') : side;
      const src = IDX[srcSide];
      const needEnd = elbows ? src.wrist : (s.aim === 'elbow' ? src.elbow : src.wrist);
      const thr = arm.seen ? s.minVisibility - 0.1 : s.minVisibility;
      // The elbow may be a little outside the picture when it isn't the point being aimed at.
      const elbowMargin = needEnd === src.elbow ? 0.02 : ELBOW_MARGIN;
      const elbowThr = needEnd === src.elbow ? thr : Math.min(thr, 0.35);
      const ok = Math.min(vis(src.shoulder), vis(needEnd)) >= thr && vis(src.elbow) >= elbowThr &&
        inFrame(image[src.shoulder]) && inFrame(image[src.elbow], elbowMargin) && inFrame(image[needEnd]) &&
        finite(world[src.shoulder]) && finite(world[src.elbow]) && finite(world[src.wrist]);
      let glitch = false;
      if (ok) {
        // Bone lengths (true metres): a sudden change means a bad frame.
        const lenU = Math.hypot(world[src.elbow].x - world[src.shoulder].x, world[src.elbow].y - world[src.shoulder].y, world[src.elbow].z - world[src.shoulder].z);
        const lenF = Math.hypot(world[src.wrist].x - world[src.elbow].x, world[src.wrist].y - world[src.elbow].y, world[src.wrist].z - world[src.elbow].z);
        if (arm.lenU.count >= 8) {
          const rU = lenU / arm.lenU.mean, rF = lenF / arm.lenF.mean;
          if (!(rU >= BONE_MIN && rU <= BONE_MAX && rF >= BONE_MIN && rF <= BONE_MAX)) {
            this.stats.rejectedBones++;
            glitch = true;
            // Persistently different: the person moved closer/further. Start over.
            if (++arm.badBones > 8) { arm.lenU.reset(); arm.lenF.reset(); arm.badBones = 0; }
          }
        }
        // Sudden huge swing of the upper arm (or rigid arm): believe it only if it persists.
        if (!glitch) {
          vec(world[src.shoulder], S); vec(world[elbows || s.aim === 'elbow' ? src.elbow : src.wrist], E);
          _a.subVectors(E, S);
          if (_a.lengthSq() > 1e-8 && arm.hasTarget && arm.lastT >= 0 && t - arm.lastT < 0.15 &&
              _a.normalize().angleTo(arm.lastU) > SWING && arm.suspect < 3) {
            arm.suspect++; this.stats.rejectedSwings++;
            glitch = true;
          } else arm.suspect = 0;
        }
        if (!glitch) { arm.badBones = 0; arm.lenU.push(lenU); arm.lenF.push(lenF); }
      }
      if (glitch) for (const i of [src.elbow, src.wrist, src.index, src.pinky]) skip.add(i);
      plan[side] = { src, srcSide, ok, glitch };
    }

    // 2. 1€-filter the landmarks we use. Low-confidence points are skipped (so garbage
    //    doesn't drag the filter); the filter restarts by itself after a gap.
    const cutoff = smoothingToCutoff(s.smoothing), beta = 6 * s.responsiveness;
    for (const i of USED) {
      if (skip.has(i)) continue;   // keep last frame's filtered value
      if (!finite(world[i]) || vis(i) < 0.3) { this.fw[i] = null; continue; }
      let f = this.lm.get(i);
      if (!f) this.lm.set(i, (f = new OneEuroPoint(1, 0, 1, 0.5, 0.05)));
      const p = f.setParams(cutoff, beta).filter(world[i], t);
      this.fw[i] = { x: p.x, y: p.y, z: p.z };
    }
    const fw = this.fw;

    for (const side of ['left', 'right']) {
      const arm = this.arms[side];
      const offset = side === 'left' ? offsetDeg : -offsetDeg;   // mirrored, so one setting fixes both hands
      const { src, srcSide, ok, glitch } = plan[side];
      if (glitch) continue;   // a bad frame says nothing: keep state, don't count it as missing
      const okNow = ok && !!fw[src.shoulder] && !!fw[src.elbow] && !!fw[src.wrist];
      arm.seen = arm.confirm.update(okNow);
      if (!okNow) { arm.handSeen = false; continue; }   // keep the last target while confirming

      vec(fw[src.shoulder], S); vec(fw[src.elbow], E); vec(fw[src.wrist], W);

      _a.subVectors(elbows || s.aim === 'elbow' ? E : W, S);
      if (_a.lengthSq() < 1e-8) continue;
      arm.lastU.copy(_a.normalize()); arm.lastT = t;

      // Hand direction: the Hand Landmarker when it found this hand (precise), else the
      // body model's rough index/pinky points. Keep the last direction while both drop out.
      arm.handSource = null;
      const hand = body.hands?.[srcSide];
      const k = hand && knuckleLine(hand, _k);
      if (k) {
        vec(k, _a, 1);
        if (_a.lengthSq() > 1e-10) { arm.hand.copy(_a.normalize()); arm.handSeen = true; arm.handSource = 'hand'; }
      } else if (fw[src.index] && fw[src.pinky] && Math.min(vis(src.index), vis(src.pinky)) >= Math.min(s.minVisibility, 0.4)) {
        vec(fw[src.index], _a, 1).sub(vec(fw[src.pinky], _b, 1));
        if (_a.lengthSq() > 1e-8) { arm.hand.copy(_a.normalize()); arm.handSeen = true; arm.handSource = 'pose'; }
      }
      const useHand = s.handTwist && arm.handSeen;

      if (elbows) solveJointed(arm, useHand, offset, s.twistAmount);
      else solveRigid(arm, s.aim, useHand, offset, s.twistAmount);
      arm.qT.copy(_qU); arm.qeT.copy(_qE);
      arm.hasTarget = true;
    }

    this.ingestTorso(image, fw, settings, vis);
  }

  /** Body turn (yaw) and tilt (roll) from the shoulder line. */
  ingestTorso(image, fw, settings, vis) {
    const mirror = settings.tracking.mirror, n = settings.tracking.neutral, t = this.torso;
    const A = IDX[mirror ? 'right' : 'left'].shoulder, B = IDX[mirror ? 'left' : 'right'].shoulder;  // avatar left, avatar right
    const visible = !!(fw[A] && fw[B] && Math.min(vis(A), vis(B)) >= 0.5 && inFrame(image[A]) && inFrame(image[B]));
    const m = mirror ? -1 : 1;
    // Avatar-space shoulder line (avatar right -> avatar left), full depth.
    const dx = visible ? (fw[A].x - fw[B].x) * m : 0;
    // Shoulders crossed or edge-on is not a usable reading either: it counts as "not seen"
    // (so the body eases back) instead of silently keeping an old target.
    const ok = visible && dx >= 0.05;
    t.seen = t.confirm.update(ok);
    if (!ok) return;
    const dy = -(fw[A].y - fw[B].y), dz = -(fw[A].z - fw[B].z);
    const yaw = Math.atan2(-dz, dx), roll = Math.atan2(dy, dx);
    this.torsoRaw = { yaw, roll };
    t.yawT = clamp(yaw - n.torsoYaw, -0.7, 0.7);
    t.rollT = clamp(roll - n.torsoRoll, -0.4, 0.4);
  }
}

/** Upper arm + elbow from S, E, W (avatar space) into _qU / _qE. */
function solveJointed(arm, useHand, offset, twistAmount) {
  _u.subVectors(E, S); _f.subVectors(W, E);
  if (_u.lengthSq() < 1e-6 || _f.lengthSq() < 1e-6) { _qU.copy(arm.qT); _qE.copy(arm.qeT); return; }
  _u.normalize(); _f.normalize();
  // Upper arm's front: the bend direction when the elbow is bent, the hand's when straight.
  _z.copy(_f).addScaledVector(_u, -_f.dot(_u));
  const bentness = smoothstep(0.15, 0.5, _z.length());
  const haveBend = _z.lengthSq() > 1e-6 && !!_z.normalize();
  const haveHand = useHand && perpTo(arm.hand, _u, _h);
  if (haveHand) _h.applyAxisAngle(_u, -offset);
  if (haveBend && haveHand) {
    _a.copy(_h).multiplyScalar(1 - bentness).addScaledVector(_z, bentness);
    if (_a.lengthSq() > 0.01) _z.copy(_a.normalize()); else if (bentness < 0.5) _z.copy(_h);
  } else if (haveHand) _z.copy(_h);
  else {
    // No hand: the previous turn while the arm is straight (a straight arm says nothing
    // about its turn), handing over to the bend direction as the elbow bends.
    const havePrev = perpTo(arm.bendDir, _u, _a) || perpTo(FORWARD, _u, _a);
    if (haveBend && havePrev) {
      _b.copy(_a).multiplyScalar(1 - bentness).addScaledVector(_z, bentness);
      _z.copy(_b.lengthSq() > 0.01 ? _b.normalize() : (bentness >= 0.5 ? _z : _a));
    } else if (havePrev) _z.copy(_a);
    else if (!haveBend) _z.set(1, 0, 0);
  }
  arm.bendDir.copy(_z);
  // Upper arm frame: local -Y along the arm, local +Z (the arm's front) as chosen above.
  _y.copy(_u).negate();
  _x.crossVectors(_y, _z).normalize();
  _z.crossVectors(_x, _y);
  _qU.setFromRotationMatrix(_m.makeBasis(_x, _y, _z));
  // Elbow: aim the forearm at the wrist from inside the upper arm's frame. When the
  // upper arm's front follows the bend this is a pure hinge; while it's blending
  // towards the hand it may lean slightly sideways so the forearm still hits the wrist.
  _b.copy(_f).applyQuaternion(_qW.copy(_qU).invert());
  _qE.setFromUnitVectors(DOWN, _b);
  // Remaining hand turn twists the forearm around its own length.
  _qW.copy(_qU).multiply(_qE);
  if (useHand && perpTo(arm.hand, _f, _a)) {
    _a.applyAxisAngle(_f, -offset);
    if (perpTo(_b.copy(FORWARD).applyQuaternion(_qW), _f, _b)) {
      _qT.setFromAxisAngle(Y_AXIS, -signedAngle(_b, _a, _f) * twistAmount);   // local +Y points back up the forearm
      _qE.multiply(_qT);
    }
  }
}

/** One rigid block pointing at the wrist (or elbow) into _qU; _qE = identity. */
function solveRigid(arm, aim, useHand, offset, twistAmount) {
  _f.subVectors(aim === 'elbow' ? E : W, S);
  if (_f.lengthSq() < 1e-6) { _qU.copy(arm.qT); _qE.identity(); return; }
  _f.normalize();
  _qU.setFromUnitVectors(DOWN, _f);
  if (useHand && perpTo(arm.hand, _f, _a)) {
    _a.applyAxisAngle(_f, -offset);
    if (perpTo(_b.copy(FORWARD).applyQuaternion(_qU), _f, _b)) {
      _qT.setFromAxisAngle(_f, signedAngle(_b, _a, _f) * twistAmount);
      _qU.premultiply(_qT);
    }
  }
  _qE.identity();
}
