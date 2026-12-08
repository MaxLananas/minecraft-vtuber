// Skin loading: file upload, username lookup, legacy 64x32 conversion,
// slim-arm detection, and a built-in placeholder skin.
import { T } from './i18n.js';
import { faceSpecs } from './model.js';
import { idbGet, idbSet, idbDelete } from './idb.js';

const SKIN_KEY = 'mcvt.skin.v1';
// HD skins go up to 1024×1024 (16 texels per Minecraft pixel). Bigger ones would build
// millions of voxels per expression and freeze the page.
export const MAX_SKIN_WIDTH = 1024;
const LOOKUP_TIMEOUT = 10000;

/**
 * Is w×h a usable skin size? Returns an error message, or '' when it is fine.
 * 64×64 or 64×32, or an HD multiple of those, up to MAX_SKIN_WIDTH wide.
 */
export function skinSizeProblem(w, h) {
  if (!(w >= 64) || !(h >= 32) || w % 64 !== 0 || (h !== w && h !== w / 2)) {
    return T('Not a Minecraft skin: expected 64×64 or 64×32 (or HD multiples), got {w}×{h}', { w: w | 0, h: h | 0 });
  }
  if (w > MAX_SKIN_WIDTH) return T('That HD skin is too large ({w}×{h}): {max}×{max} is the maximum', { w, h, max: MAX_SKIN_WIDTH });
  return '';
}

/** Result: { canvas, data (ImageData), scale (texels per MC pixel), slim, dataURL } */
export function prepareSkin(img) {
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  const problem = skinSizeProblem(w, h);
  if (problem) throw new Error(problem);
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = w;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error(T('Could not prepare the skin (no 2D canvas available)'));
  ctx.clearRect(0, 0, w, w);
  ctx.drawImage(img, 0, 0);
  if (h === w / 2) convertLegacy(ctx, w);
  const data = ctx.getImageData(0, 0, w, w);
  const scale = w / 64;
  return { canvas, data, scale, slim: detectSlim(data, scale), dataURL: canvas.toDataURL('image/png') };
}

// Old 64x32 skins have no separate left arm/leg: mirror the right ones across.
function convertLegacy(ctx, width) {
  const s = width / 64;
  const copy = (sx, sy, w, h, dx, dy) => {
    const d = ctx.getImageData(sx * s, sy * s, w * s, h * s);
    const out = ctx.createImageData(d.width, d.height);
    for (let y = 0; y < d.height; y++) for (let x = 0; x < d.width; x++) {
      const a = (y * d.width + x) * 4, b = (y * d.width + (d.width - 1 - x)) * 4;
      for (let c = 0; c < 4; c++) out.data[b + c] = d.data[a + c];
    }
    ctx.putImageData(out, dx * s, dy * s);
  };
  copy(4, 16, 4, 4, 20, 48); copy(8, 16, 4, 4, 24, 48);
  copy(0, 20, 4, 12, 24, 52); copy(4, 20, 4, 12, 20, 52);
  copy(8, 20, 4, 12, 16, 52); copy(12, 20, 4, 12, 28, 52);
  copy(44, 16, 4, 4, 36, 48); copy(48, 16, 4, 4, 40, 48);
  copy(40, 20, 4, 12, 40, 52); copy(44, 20, 4, 12, 36, 52);
  copy(48, 20, 4, 12, 32, 52); copy(52, 20, 4, 12, 44, 52);
  // Like the game: a legacy hat layer with no transparent pixels at all is
  // treated as unused (many old skins filled it with solid black or white).
  const hat = ctx.getImageData(32 * s, 0, 32 * s, 16 * s);
  let opaque = true;
  for (let k = 3; k < hat.data.length; k += 4) if (hat.data[k] < 128) { opaque = false; break; }
  if (opaque) ctx.clearRect(32 * s, 0, 32 * s, 16 * s);
}

// Slim (Alex-style) skins leave the 4th column of the right arm's front transparent.
function detectSlim(data, s) {
  for (let y = 20 * s; y < 32 * s; y++) for (let x = 54 * s; x < 56 * s; x++) {
    if (data.data[(y * data.width + x) * 4 + 3] !== 0) return false;
  }
  return true;
}

/** @param {string} src @returns {Promise<HTMLImageElement>} */
export function loadImage(src, timeout = 15000) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const timer = setTimeout(() => { img.src = ''; reject(new Error(T('The image took too long to load'))); }, timeout);
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = () => { clearTimeout(timer); resolve(img); };
    img.onerror = () => { clearTimeout(timer); reject(new Error(T('Could not load image (is it a PNG?)'))); };
    img.src = src;
  });
}

export async function skinFromFile(file) {
  const url = URL.createObjectURL(file);
  try { return prepareSkin(await loadImage(url)); } finally { URL.revokeObjectURL(url); }
}

export async function skinFromUsername(name) {
  name = name.trim();
  if (!/^[A-Za-z0-9_]{1,16}$/.test(name)) throw new Error(T('That is not a valid Minecraft username'));
  let res;
  try {
    res = await fetch(`https://mc-heads.net/skin/${encodeURIComponent(name)}`, { signal: AbortSignal.timeout(LOOKUP_TIMEOUT) });
  } catch (e) {
    throw new Error(e?.name === 'TimeoutError' ? T('The skin server did not answer. Try again later.') : T('Could not reach the skin server. Are you online?'));
  }
  if (res.status === 404) throw new Error(T('No Minecraft account called {name}', { name }));
  if (!res.ok) throw new Error(T('Skin lookup failed ({status})', { status: res.status }));
  const url = URL.createObjectURL(await res.blob());
  try { return prepareSkin(await loadImage(url)); } finally { URL.revokeObjectURL(url); }
}

// The skin is remembered in IndexedDB (no 5 MB limit, so HD skins fit too). Older
// versions used localStorage: that copy is still read once and then moved over.
const ls = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); return true; } catch { return false; } },
  del(k) { try { localStorage.removeItem(k); } catch { /* storage disabled */ } },
};

/** Remember the skin for next time. Resolves true when it was saved somewhere. */
export async function storeSkin(dataURL) {
  try { await idbSet(SKIN_KEY, dataURL); ls.del(SKIN_KEY); return true; }
  catch (e) {
    if (ls.set(SKIN_KEY, dataURL)) return true;
    console.warn('Could not remember the skin', e);
    return false;
  }
}
export async function clearStoredSkin() {
  ls.del(SKIN_KEY);
  await idbDelete(SKIN_KEY).catch(() => {});
}
export async function storedSkin() {
  let url = await idbGet(SKIN_KEY);
  if (typeof url !== 'string') {
    url = ls.get(SKIN_KEY);
    if (url) storeSkin(url);   // migrate the old localStorage copy
  }
  if (!url) return null;
  try { return prepareSkin(await loadImage(url)); } catch { return null; }
}

// ---------------------------------------------------------------------------
// Built-in placeholder skin (an original design), painted procedurally.
export function defaultSkin() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d'));
  const put = (x, y, col) => { if (col) { ctx.fillStyle = col; ctx.fillRect(x, y, 1, 1); } };
  const paint = (u, v, w, h, d, fn) => {
    for (const f of faceSpecs(w, h, d)) {
      for (let j = 0; j < f.rows; j++) for (let i = 0; i < f.cols; i++) {
        put(u + f.su + i, v + f.sv + j, fn(f.name, i, j, f.cols, f.rows));
      }
    }
  };
  const SKIN = '#e3b08a', SKIN_D = '#cf9a76', HAIR = '#3d2a1e', HAIR_L = '#56402e';
  const SHIRT = '#2f9e8f', SHIRT_D = '#257f73', PANTS = '#36426e', PANTS_D = '#2b3559', SHOE = '#2a2a2e';
  const noise = (a, b, i, j) => ((i * 7 + j * 13) % 5 === 0 ? b : a);

  // Head
  paint(0, 0, 8, 8, 8, (face, i, j) => {
    if (face === 'top') return noise(HAIR, HAIR_L, i, j);
    if (face === 'bottom') return SKIN_D;
    if (face === 'back') return j < 7 ? noise(HAIR, HAIR_L, i, j) : SKIN_D;
    if (face === 'right' || face === 'left') {
      if (j < 3 || (j < 6 && (face === 'right' ? i < 4 : i > 3))) return noise(HAIR, HAIR_L, i, j);
      return SKIN;
    }
    // front
    if (j < 2) return noise(HAIR, HAIR_L, i, j);
    if (j === 2 && (i === 0 || i === 7)) return HAIR;
    if (j === 3 && (i === 1 || i === 2 || i === 5 || i === 6)) return '#6b4a35'; // brows
    if (j === 4) { if (i === 1 || i === 6) return '#ffffff'; if (i === 2 || i === 5) return '#3b6fd1'; }
    if (j === 5 && (i === 3 || i === 4)) return SKIN_D;                    // nose
    if (j === 6 && (i === 3 || i === 4)) return '#9a5547';                 // mouth
    return SKIN;
  });
  // Body
  paint(16, 16, 8, 12, 4, (face, i, j) => (j === 11 ? SHIRT_D : noise(SHIRT, SHIRT_D, i, j + 3)));
  // Arms (classic): sleeve on top 4 rows, skin below
  const arm = (face, i, j) => (face === 'top' ? SHIRT : face === 'bottom' ? SKIN_D : j < 4 ? SHIRT : SKIN);
  paint(40, 16, 4, 12, 4, arm);
  paint(32, 48, 4, 12, 4, arm);
  // Legs: trousers + shoes
  const leg = (face, i, j) => (face === 'bottom' ? SHOE : face === 'top' ? PANTS : j >= 10 ? SHOE : noise(PANTS, PANTS_D, i, j));
  paint(0, 16, 4, 12, 4, leg);
  paint(16, 48, 4, 12, 4, leg);
  // Outer layer: a little headphone band on the hat layer and a jacket hem
  paint(32, 0, 8, 8, 8, (face, i, j) => {
    if (face === 'top' && (i === 3 || i === 4)) return '#e8e8f0';
    if ((face === 'right' || face === 'left') && j < 4 && (i === 3 || i === 4)) return '#e8e8f0';
    if ((face === 'right' || face === 'left') && j >= 3 && j <= 5 && i >= 2 && i <= 5) return '#ff6b8b';
    return null;
  });
  paint(16, 32, 8, 12, 4, (face, i, j) => (face !== 'top' && face !== 'bottom' && j === 11 ? '#1d6b61' : null));
  return prepareSkin(c);
}
