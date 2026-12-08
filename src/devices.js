// Camera / microphone pickers: MediaDeviceInfo lists -> { label: deviceId } menus.
import { T } from './i18n.js';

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
 * @param {string} [savedLabel]  menu label of the saved device while it is unplugged
 * @returns {Record<string, string>}
 */
export function deviceOptions(devices, defaultLabel, noun, selected = '', savedLabel = `Saved ${noun.toLowerCase()} (not connected)`) {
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
  if (selected && !seen.has(selected)) out[savedLabel] = selected;
  return out;
}

/**
 * Friendly message for getUserMedia / device errors (webcam or microphone).
 * @param {any} e
 * @param {string} [what]  'Webcam', 'Microphone'…
 */
export function mediaErrorMessage(e, what = 'Webcam') {
  // Whole sentences per device: other languages don't build them the same way.
  const mic = what === 'Microphone';
  switch (e?.name) {
    case 'NotAllowedError': case 'SecurityError':
      return mic ? T('Microphone permission was denied. Allow it in the address bar, then try again.')
        : T('Webcam permission was denied. Allow it in the address bar, then try again.');
    case 'NotFoundError': case 'OverconstrainedError':
      return mic ? T('Microphone not found. Is it plugged in?') : T('Webcam not found. Is it plugged in?');
    case 'NotReadableError': case 'AbortError':
      return mic ? T('Microphone is busy or blocked: another app (OBS, Discord, Zoom, Teams…) may be using it.')
        : T('Webcam is busy or blocked: another app (OBS, Discord, Zoom, Teams…) may be using it.');
    case 'TimeoutError':
      return mic ? T('Microphone didn’t respond. Unplug and replug it, or pick another one.')
        : T('Webcam didn’t respond. Unplug and replug it, or pick another one.');
    default: {
      const error = e?.message || String(e);
      return mic ? T('Microphone error: {error}', { error }) : T('Webcam error: {error}', { error });
    }
  }
}
