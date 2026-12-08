// Settings files: export everything (settings, skin, background) to one JSON file, and
// read such a file back. Reading validates everything; nothing in the file is trusted.
import { T } from './i18n.js';
import { sanitizeSettings } from './settings.js';

const MAX_FILE = 60e6;            // refuse absurd files before parsing them
const MAX_BG_EXPORT = 20e6;       // backgrounds above this aren't embedded in exports
const DATA_URL_IMAGE = /^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/;
const DATA_URL_MEDIA = /^data:(image|video)\/[\w.+-]+;base64,[A-Za-z0-9+/=]+$/;

const blobToDataURL = (blob) => new Promise((resolve, reject) => {
  const fr = new FileReader();
  fr.onload = () => resolve(fr.result);
  fr.onerror = () => reject(fr.error);
  fr.readAsDataURL(blob);
});

/** Build the export file contents. */
export async function buildExport(settings, skinDataURL, backgroundBlob) {
  const out = { app: 'minecraft-vtuber', exported: new Date().toISOString(), settings, skin: skinDataURL };
  if (backgroundBlob && backgroundBlob.size <= MAX_BG_EXPORT) out.background = await blobToDataURL(backgroundBlob);
  return new Blob([JSON.stringify(out, null, 2)], { type: 'application/json' });
}

/** Offer a blob as a download. */
export function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/**
 * Parse an exported (or plain settings) JSON text.
 * Returns { settings, skin: dataURL|null, background: dataURL|null }. Throws a
 * readable Error for files that aren't settings at all.
 */
export function parseSettingsFile(text) {
  if (typeof text !== 'string' || text.length > MAX_FILE) throw new Error(T('That file is too large to be a settings file'));
  let json;
  try { json = JSON.parse(text); } catch { throw new Error(T('That file is not valid JSON')); }
  if (!json || typeof json !== 'object' || Array.isArray(json)) throw new Error(T('That file does not contain settings'));
  const raw = json.settings ?? json;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(T('That file does not contain settings'));
  const known = ['model', 'tracking', 'audio', 'scene', 'lighting', 'arms', 'face', 'perf'];
  if (!known.some((k) => k in raw)) throw new Error(T('That file does not look like Minecraft VTuber settings'));
  return {
    settings: sanitizeSettings(raw),
    skin: typeof json.skin === 'string' && DATA_URL_IMAGE.test(json.skin) ? json.skin : null,
    background: typeof json.background === 'string' && DATA_URL_MEDIA.test(json.background) ? json.background : null,
  };
}
