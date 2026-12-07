// MediaPipe Hand Landmarker results -> which hand belongs to which arm.
//
// The hand model is much more precise than the body model's three rough hand points:
// on a test photo of someone waving, the body model put the wrist 16 cm off while the
// hand model found it exactly. But its Left/Right label is documented inconsistently
// (it historically assumed a mirrored selfie image), so it's only a tie-breaker:
// hands are matched to the body's wrists by position first.
//
// Sides are the subject's own ('left' = the person's left hand).

/** Hand landmark indices. */
export const HAND = { wrist: 0, indexMcp: 5, middleMcp: 9, pinkyMcp: 17 };
const POSE_WRIST = { left: 15, right: 16 };

/**
 * result: HandLandmarkerResult ({ landmarks, worldLandmarks, handednesses|handedness })
 * pose:   body landmarks in image coordinates (or null)
 * aspect: video width / height (distances are measured in width units)
 * Returns { left, right }, each null or { image, world, score }.
 */
export function assignHands(result, pose, aspect = 4 / 3, { maxDist = 0.25, minVis = 0.3 } = {}) {
  const out = { left: null, right: null };
  const lms = result?.landmarks;
  if (!lms?.length) return out;
  const labels = result.handedness ?? result.handednesses ?? [];
  const dist = (a, b) => Math.hypot(a.x - b.x, (a.y - b.y) / aspect);
  const poseWrist = (side) => {
    const p = pose?.[POSE_WRIST[side]];
    return p && (p.visibility ?? 1) >= minVis ? p : null;
  };

  const hands = lms.map((image, i) => {
    const cat = labels[i]?.[0];
    const label = cat?.categoryName === 'Left' ? 'left' : cat?.categoryName === 'Right' ? 'right' : null;
    return { image, world: result.worldLandmarks?.[i] ?? null, score: cat?.score ?? 0.5, label, i };
  }).filter((h) => h.image?.length === 21 && h.world?.length === 21);

  // Every (hand, side) pairing with a cost: distance to that side's body wrist, plus a
  // small penalty when the model's label disagrees. Greedy lowest-cost assignment.
  const pairs = [];
  for (const h of hands) {
    for (const side of ['left', 'right']) {
      const pw = poseWrist(side);
      let cost;
      if (pw) {
        const d = dist(h.image[HAND.wrist], pw);
        if (d > maxDist) continue;            // nowhere near this arm
        cost = d;
      } else {
        // No body wrist to compare: rely on the label, and if there is none, on the side of
        // the picture (the camera image isn't mirrored: the subject's left hand is on the right).
        const x = h.image[HAND.wrist].x;
        cost = maxDist + 0.01 * (side === 'left' ? 1 - x : x);
      }
      if (h.label && h.label !== side) cost += 0.12;
      pairs.push({ h, side, cost });
    }
  }
  pairs.sort((a, b) => a.cost - b.cost);
  const used = new Set();
  for (const { h, side } of pairs) {
    if (out[side] || used.has(h.i)) continue;
    out[side] = { image: h.image, world: h.world, score: h.score };
    used.add(h.i);
  }
  return out;
}

/**
 * Knuckle line (pinky knuckle -> index knuckle) of one hand, in MediaPipe camera axes
 * (x right in the image, y down, z away from the camera). Hand world landmarks use the
 * same axes as the body's (checked against image coordinates on test photos).
 */
export function knuckleLine(hand, out = { x: 0, y: 0, z: 0 }) {
  const w = hand?.world;
  if (!w) return null;
  const a = w[HAND.indexMcp], b = w[HAND.pinkyMcp];
  out.x = a.x - b.x; out.y = a.y - b.y; out.z = a.z - b.z;
  return Math.hypot(out.x, out.y, out.z) > 1e-4 ? out : null;
}
