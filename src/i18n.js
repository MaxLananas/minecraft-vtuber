// Interface language. The source text (English) is the key, gettext style:
//   T('Start webcam')                      -> 'Démarrer la webcam' in French
//   T('{n} connected ✔', { n: 2 })         -> '2 connecté(s) ✔'
// Missing translations fall back to the English text, so nothing is ever blank.
// test/i18n.test.js checks that every key used in the code has a French translation
// with the same {placeholders}, and that no translation is left unused.
//
// The language is chosen before anything is drawn: ?lang=xx in the URL, else the saved
// choice, else French. Changing it reloads the page (the settings panel is built once).

import { FR } from './i18n-fr.js';

export const LANGUAGES = /** @type {const} */ (['fr', 'en']);
/** @typedef {'fr' | 'en'} Language */

const STORAGE_KEY = 'mcvt.lang';
/** @type {Record<string, Record<string, string>>} */
const DICTS = { fr: FR, en: {} };

/** @returns {Language} */
function initialLanguage() {
  const valid = (v) => (LANGUAGES.includes(/** @type {any} */ (v)) ? /** @type {Language} */ (v) : null);
  try {
    const fromUrl = valid(new URLSearchParams(globalThis.location?.search ?? '').get('lang'));
    if (fromUrl) return fromUrl;
  } catch { /* no URL (tests) */ }
  try {
    const saved = valid(globalThis.localStorage?.getItem(STORAGE_KEY));
    if (saved) return saved;
  } catch { /* storage disabled */ }
  return 'fr';
}

/** @type {Language} */
let lang = initialLanguage();

export const getLanguage = () => lang;

/**
 * Switch language (and remember it unless remember = false). The caller reloads the page
 * so that every label is rebuilt.
 * @param {string} l
 * @returns {boolean} whether it is a supported language
 */
export function setLanguage(l, remember = true) {
  if (!LANGUAGES.includes(/** @type {any} */ (l))) return false;
  lang = /** @type {Language} */ (l);
  if (remember) { try { globalThis.localStorage?.setItem(STORAGE_KEY, lang); } catch { /* storage disabled */ } }
  return true;
}

/**
 * Translate an English source text, filling {placeholders} from params.
 * @param {string} text
 * @param {Record<string, string | number>} [params]
 */
export function T(text, params) {
  const found = DICTS[lang]?.[text];
  const s = found === undefined ? text : lang === 'fr' ? frenchSpacing(found) : found;
  if (!params) return s;
  return s.replace(/\{(\w+)\}/g, (m, k) => (k in params ? String(params[k]) : m));
}

/**
 * French typography: a non-breaking space before : ; ? ! » and after «, so the
 * punctuation never starts a new line. Only applied to our own translations.
 * @param {string} s
 */
export function frenchSpacing(s) {
  return s.replace(/ ([:;?!»])/g, '\u00a0$1').replace(/« /g, '«\u00a0');
}

/**
 * Translate the labels of a lil-gui options object ({ label: value }), keeping the values.
 * @template V
 * @param {Record<string, V>} options
 * @returns {Record<string, V>}
 */
export function opts(options) {
  /** @type {Record<string, V>} */
  const out = {};
  for (const [label, value] of Object.entries(options)) out[T(label)] = value;
  return out;
}

/**
 * Translate the static page: elements marked data-i18n get their text translated, and
 * every aria-label / title / placeholder found in the dictionary is translated too.
 * @param {ParentNode} root
 */
export function translateDom(root) {
  if (globalThis.document?.documentElement) document.documentElement.lang = lang;
  if (lang === 'en' || !root?.querySelectorAll) return;
  for (const el of root.querySelectorAll('[data-i18n]')) el.textContent = T(el.getAttribute('data-i18n') || el.textContent || '');
  for (const attr of ['aria-label', 'title', 'placeholder']) {
    for (const el of root.querySelectorAll(`[${attr}]`)) el.setAttribute(attr, T(el.getAttribute(attr) || ''));
  }
}

/** Number formatted for the current language (decimal comma in French). */
export function num(v, digits = 0) {
  return Number(v).toLocaleString(lang === 'fr' ? 'fr-FR' : 'en-GB', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}
