// Background image / video behind the 3D view. The file is kept in IndexedDB
// (photos and videos are too big for localStorage) so it survives reloads.

import { T } from './i18n.js';
import { idbGet, idbSet, idbDelete } from './idb.js';

const KEY = 'background';

/**
 * Only web links, data: images and our own blob: URLs may be used as a background
 * (a hand-edited settings file could contain anything). Returns '' for the rest.
 */
export function safeBackgroundUrl(url) {
  if (typeof url !== 'string') return '';
  const u = url.trim();
  return /^(https?:\/\/|blob:|data:(image|video)\/)/i.test(u) ? u : '';
}

/** A URL as a CSS url("…") value: quotes, backslashes and line breaks escaped. */
export function cssUrl(url) {
  return `url("${url.replace(/["\\\n\r\f]/g, (c) => encodeURIComponent(c))}")`;
}
export const loadBackgroundFile = () => idbGet(KEY);
export const saveBackgroundFile = (blob) => idbSet(KEY, blob);
export const clearBackgroundFile = () => idbDelete(KEY);

const EXT_TYPES = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif',
  mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', mkv: 'video/x-matroska',
};
/**
 * Media type from a file name's extension, '' when unknown.
 * @param {string} [name]
 */
export function typeFromName(name) {
  const ext = /\.([a-z0-9]+)$/i.exec(String(name ?? ''))?.[1]?.toLowerCase();
  return (ext && EXT_TYPES[ext]) || '';
}

/** Owns the #bg element: shows an image or a looping video with fit/blur/dim. */
export class Background {
  constructor(el) {
    this.el = el;
    this.img = document.createElement('div');
    this.img.className = 'bg-img';
    this.video = document.createElement('video');
    Object.assign(this.video, { muted: true, loop: true, playsInline: true, autoplay: true });
    this.el.append(this.img, this.video);
    /** @type {string|null} object URL of the stored file */
    this.url = null;
    this.isVideo = false;
    /** @type {Blob|null} */
    this.blob = null;
    /** @type {null | ((message: string) => void)} called when the image/video can't be shown */
    this.onError = null;
    this.video.addEventListener('error', () => {
      if (this.video.style.display !== 'none' && this.video.getAttribute('src')) this.onError?.(T('This video can’t be played by the browser (try an MP4/H.264 or WebM file)'));
    });
  }

  /** Use a File/Blob (stored for next time unless store = false). */
  async setFile(blob, store = true) {
    // Some systems give certain files no type at all (e.g. .mov/.mkv on Windows): guess it from the name.
    if (!blob.type) {
      const guessed = typeFromName(/** @type {any} */ (blob).name);
      if (guessed) blob = new Blob([blob], { type: guessed });
    }
    if (!/^(image|video)\//.test(blob.type)) throw new Error(T('That file is not an image or video'));
    if (store) await saveBackgroundFile(blob);
    this.blob = blob;
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = URL.createObjectURL(blob);
    this.isVideo = blob.type.startsWith('video/');
  }

  async clearFile() {
    await clearBackgroundFile().catch(() => {});
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = null; this.blob = null; this.isVideo = false;
  }

  /** Has something to show (stored file or URL)? */
  hasSource(sc) { return !!(this.url || sc.bgUrl); }

  apply(sc) {
    const on = sc.background === 'image';
    this.el.style.display = on ? 'block' : 'none';
    if (!on) { this.video.pause(); return; }
    const link = safeBackgroundUrl(sc.bgUrl);
    const src = this.url || link;
    const video = this.url ? this.isVideo : /\.(mp4|webm|mov|m4v)(\?|#|$)/i.test(link) || /^data:video\//i.test(link);
    const fit = sc.bgFit;
    const filter = `blur(${sc.bgBlur}px) brightness(${1 - sc.bgDim})`;
    // Blur pulls in the transparent edge, so overscan slightly when blurred.
    const transform = sc.bgBlur > 0 ? `scale(${1 + sc.bgBlur / 200 + 0.02})` : '';

    this.img.style.display = video ? 'none' : 'block';
    this.video.style.display = video ? 'block' : 'none';
    if (video) {
      if (this.video.getAttribute('src') !== src) this.video.setAttribute('src', src);
      this.video.play().catch(() => {});
      Object.assign(this.video.style, {
        objectFit: { cover: 'cover', contain: 'contain', stretch: 'fill', center: 'none', tile: 'cover' }[fit],
        filter, transform,
      });
    } else {
      this.video.pause();
      Object.assign(this.img.style, {
        backgroundImage: src ? cssUrl(src) : 'none',
        backgroundSize: { cover: 'cover', contain: 'contain', stretch: '100% 100%', center: 'auto', tile: 'auto' }[fit],
        backgroundRepeat: fit === 'tile' ? 'repeat' : 'no-repeat',
        backgroundPosition: 'center',
        backgroundColor: sc.bgColor,
        filter, transform,
      });
    }
    this.el.style.backgroundColor = sc.bgColor;   // shows around "fit"/"center" images
  }
}
