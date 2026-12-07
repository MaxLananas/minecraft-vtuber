// Geometric measurements from the 478 MediaPipe face landmarks.
//
// The blendshape model alone is not reliable enough for blinks: on test photos a
// clear wink scored only 0.49 on eyeBlinkLeft (threshold 0.45), while the eye's
// shape (eye aspect ratio) dropped from ~0.30 open to ~0.10. So blinks and the mouth
// use both: the model's score and the measured shape. Distances are taken in 3D
// (landmark z is in roughly the same units as x) so turning the head distorts them less.
//
// Left/right are the subject's own (MediaPipe: landmarks 33/133 are the right eye,
// 263/362 the left one; eyeBlinkRight goes with 33/133). Verified on wink photos.

/** Eye landmarks: corners and three upper/lower lid pairs, per eye. */
export const EYES = {
  right: { outer: 33, inner: 133, lids: [[160, 144], [159, 145], [158, 153]] },
  left: { outer: 263, inner: 362, lids: [[385, 380], [386, 374], [387, 373]] },
};
export const LIPS = { upper: 13, lower: 14 };

function d3(a, b, w, h) { return Math.hypot((a.x - b.x) * w, (a.y - b.y) * h, ((a.z ?? 0) - (b.z ?? 0)) * w); }
function d2(a, b, w, h) { return Math.hypot((a.x - b.x) * w, (a.y - b.y) * h); }

/** Eye aspect ratio (Soukupová & Čech 2016): mean lid gap / eye width. ~0.3 open, < 0.12 closed. */
export function eyeAspect(lm, eye, w, h) {
  const width = d3(lm[eye.outer], lm[eye.inner], w, h);
  if (!(width > 1e-6)) return NaN;
  let gap = 0;
  for (const [a, b] of eye.lids) gap += d3(lm[a], lm[b], w, h);
  return gap / eye.lids.length / width;
}

/**
 * Per-frame face measurements.
 *  earL/earR: eye aspect ratios.
 *  visL/visR: how much of each eye faces the camera (its on-screen width relative to
 *             the wider eye, 0..1). A turned head hides the far eye, whose blink
 *             reading is then unreliable.
 *  lip:       inner lip gap / eye-corner distance (0 closed, ~0.5 wide open).
 */
export function faceMetrics(lm, w, h) {
  if (!lm || lm.length < 400 || !(w > 0) || !(h > 0)) return null;
  const earR = eyeAspect(lm, EYES.right, w, h), earL = eyeAspect(lm, EYES.left, w, h);
  const wR = d2(lm[EYES.right.outer], lm[EYES.right.inner], w, h), wL = d2(lm[EYES.left.outer], lm[EYES.left.inner], w, h);
  const wMax = Math.max(wR, wL, 1e-6);
  const iod = d3(lm[EYES.right.outer], lm[EYES.left.outer], w, h);
  const lip = iod > 1e-6 ? d3(lm[LIPS.upper], lm[LIPS.lower], w, h) / iod : NaN;
  return { earL, earR, visL: wL / wMax, visR: wR / wMax, lip };
}

/**
 * How closed one eye is, 0 (open) … 1 (closed).
 *  method 'fused' (default): average of the model's blink score and the eye shape.
 *  'model': blendshape only. 'shape': eye aspect ratio only.
 * openEar / openBlink: this person's values with eyes open (from Calibrate), so
 * naturally narrow eyes don't read as half closed.
 */
export function eyeClosure(blink, ear, { method = 'fused', openEar = 0.3, openBlink = 0.12 } = {}) {
  const bs = Number.isFinite(blink) ? Math.max(0, Math.min(1, (blink - openBlink) / Math.max(0.2, 0.65 - openBlink))) : NaN;
  // Closed eyes measure about a quarter of the open aspect ratio.
  const sh = Number.isFinite(ear) && openEar > 0 ? Math.max(0, Math.min(1, (openEar - ear) / (openEar * 0.75))) : NaN;
  if (method === 'model') return Number.isFinite(bs) ? bs : (Number.isFinite(sh) ? sh : 0);
  if (method === 'shape') return Number.isFinite(sh) ? sh : (Number.isFinite(bs) ? bs : 0);
  if (Number.isFinite(bs) && Number.isFinite(sh)) return (bs + sh) / 2;
  return Number.isFinite(bs) ? bs : Number.isFinite(sh) ? sh : 0;
}

/**
 * Mouth openness 0..1 for the face-driven mouth.
 *  'jaw': the model's jawOpen only.
 *  'fused' (default): jawOpen averaged with the measured lip gap. The lip gap reacts
 *  to the small openings of normal speech that jawOpen barely registers. It's trusted
 *  less as the head turns away (eyeVis = visibility of the less visible eye).
 */
export function mouthOpenness(jaw, lip, eyeVis = 1, method = 'fused') {
  const j = Number.isFinite(jaw) ? Math.max(0, Math.min(1, jaw)) : 0;
  if (method === 'jaw' || !Number.isFinite(lip)) return j;
  // ~0.4 of the eye-corner distance is a wide-open mouth; speech is ~0.05-0.15.
  const l = Math.max(0, Math.min(1, lip / 0.4));
  const wLip = 0.5 * Math.max(0, Math.min(1, (eyeVis - 0.4) / 0.4));
  return j * (1 - wLip) + l * wLip;
}
