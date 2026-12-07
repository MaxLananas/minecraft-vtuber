// Camera / microphone pickers: MediaDeviceInfo lists -> { label: deviceId } menus.

/**
 * Build the options of a device menu.
 *  - Labels are empty until the user grants permission: numbered names are used instead.
 *  - Two devices can share a label (two identical webcams): they get " (2)", " (3)"…
 *    so neither one disappears from the menu.
 *  - The saved device may be unplugged right now: it stays in the menu as
 *    "(not connected)" so the setting is still visible and comes back when replugged.
 * @param {{ deviceId: string, label?: string }[]} devices
 * @param {string} defaultLabel  e.g. 'Default camera'
 * @param {string} noun          e.g. 'Camera' (for unlabelled devices)
 * @param {string} [selected]    saved deviceId
 * @returns {Record<string, string>}
 */
export function deviceOptions(devices, defaultLabel, noun, selected = '') {
  /** @type {Record<string, string>} */
  const out = { [defaultLabel]: '' };
  const seen = new Set();
  let n = 0;
  for (const d of devices) {
    if (!d || typeof d.deviceId !== 'string' || d.deviceId === '' || seen.has(d.deviceId)) continue;
    seen.add(d.deviceId);
    n++;
    const base = (d.label || '').trim() || `${noun} ${n}`;
    let label = base, k = 2;
    while (label in out) label = `${base} (${k++})`;
    out[label] = d.deviceId;
  }
  if (selected && !seen.has(selected)) out[`Saved ${noun.toLowerCase()} (not connected)`] = selected;
  return out;
}

/**
 * Friendly message for getUserMedia / device errors (webcam or microphone).
 * @param {any} e
 * @param {string} [what]  'Webcam', 'Microphone'…
 */
export function mediaErrorMessage(e, what = 'Webcam') {
  switch (e?.name) {
    case 'NotAllowedError': case 'SecurityError':
      return `${what} permission was denied. Allow it in the address bar, then try again.`;
    case 'NotFoundError': case 'OverconstrainedError':
      return `${what} not found. Is it plugged in?`;
    case 'NotReadableError': case 'AbortError':
      return `${what} is busy or blocked: another app (OBS, Discord, Zoom, Teams…) may be using it.`;
    case 'TimeoutError':
      return `${what} didn't respond. Unplug and replug it, or pick another one.`;
    default:
      return `${what} error: ${e?.message || e}`;
  }
}
