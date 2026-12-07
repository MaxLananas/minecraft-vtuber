// Frame timestamps for the tracking filters. Pure (no DOM), unit tested.

/**
 * Timestamp (ms) for the filters: the frame's capture time when the browser knows it
 * and it is plausible (not in the future, not older than 250 ms, after the previous
 * frame), otherwise the time we processed it. Always strictly increasing, so the 1€
 * filters never see a zero or negative time step.
 * @param {number} capture  requestVideoFrameCallback captureTime/expectedDisplayTime (0 = unknown)
 * @param {number} now      performance.now() when the frame is processed
 * @param {number} last     the value returned for the previous frame
 */
export function frameTime(capture, now, last) {
  const ok = capture > 0 && capture <= now + 1 && now - capture < 250 && capture > last;
  const t = ok ? capture : now;
  return t > last ? t : last + 0.001;
}
