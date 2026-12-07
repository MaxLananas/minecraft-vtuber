// On-screen status: status line, toasts, FPS counter, mouth meter, preview caption.
// Everything writes to the DOM only when the text actually changes.

const $ = (id) => document.getElementById(id);
/** querySelector typed as an HTMLElement (the HUD only queries its own markup). */
const q = (root, sel) => /** @type {HTMLElement|null} */ (root.querySelector(sel));

export class Hud {
  constructor() {
    this._statusText = null;
    this._statusLevel = null;
    this._micLabel = null;
    /** @type {any} */
    this._toastT = 0;
  }

  status(text, level = 'ok', quiet = false) {
    if (quiet && this._statusText === text && this._statusLevel === level) return;
    this._statusText = text; this._statusLevel = level;
    const t = $('status-text'), el = $('status');
    if (t) t.textContent = text;
    if (el) el.className = `hud ${level}`;
  }

  toast(text, error = false) {
    const t = $('toast');
    if (!t) return;
    t.textContent = text;
    t.classList.toggle('error', error);
    // Errors interrupt a screen reader; other messages wait their turn.
    t.setAttribute('role', error ? 'alert' : 'status');
    t.setAttribute('aria-live', error ? 'assertive' : 'polite');
    t.classList.add('show');
    clearTimeout(this._toastT);
    // Long messages stay up longer (reading time ~ 15 characters per second).
    const ms = Math.min(12000, Math.max(error ? 4200 : 2600, text.length * 65));
    this._toastT = setTimeout(() => t.classList.remove('show'), ms);
  }

  /** FPS / timing counter. parts: array of HTML-safe strings we built ourselves. */
  fps(show, parts) {
    const el = $('fps');
    if (!el) return;
    if (!show) { el.style.display = 'none'; return; }
    el.style.display = 'block';
    const html = parts.join('<span class="sep">|</span>');
    if (el.innerHTML !== html) el.innerHTML = html;
  }

  /**
   * Mouth meter: a mic bar and a face bar, each with talking/loud marks.
   * m: { showMic, showFace, micDb, quietDb, loudDb, face, faceQuiet, faceLoud, label }
   */
  mouth(m) {
    const el = $('mic');
    if (!el) return;
    el.style.display = m.showMic || m.showFace ? 'block' : 'none';
    if (!m.showMic && !m.showFace) return;
    const pct = (v) => `${Math.max(0, Math.min(100, v))}%`;
    const set = (name, show, value, quiet, loud) => {
      const row = q(el, `[data-m="${name}"]`);
      if (!row) return;
      row.style.display = show ? 'flex' : 'none';
      if (!show) return;
      const fill = q(row, '.fill'), tq = q(row, '.tick.quiet'), tl = q(row, '.tick.loud');
      if (fill) fill.style.width = pct(value);
      if (tq) tq.style.left = pct(quiet);
      if (tl) tl.style.left = pct(loud);
      row.setAttribute('aria-valuenow', String(Math.round(Math.max(0, Math.min(100, value)))));
    };
    const db = (v) => ((v + 80) / 80) * 100;
    set('mic', m.showMic, db(m.micDb), db(m.quietDb), db(m.loudDb));
    set('face', m.showFace, m.face * 100, m.faceQuiet * 100, m.faceLoud * 100);
    if (m.label !== this._micLabel) { const s = $('mic-state'); if (s) s.textContent = m.label; this._micLabel = m.label; }
  }

  previewTag(text, lost) {
    const tag = $('preview-tag');
    if (!tag) return;
    if (tag.textContent !== text) tag.textContent = text;
    tag.classList.toggle('lost', lost);
  }
}
