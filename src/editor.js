// Pixel editor for the expression faces (Normal / Eyes closed / Talking / Loud).
import { T } from './i18n.js';
import { FACE_STATES, emptyPatch, composeState, visibleFace, facePalette, autoPatches } from './faces.js';
import { UndoStack } from './undo.js';

/** Text made safe for HTML text and attribute values. */
const esc = (text) => String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Translated tab name of a face state (FACE_STATES labels are dictionary keys). */
const faceLabel = (state) => T(state.label);   // i18n-dynamic

const CELL = 34;
const STATE_FOR_TAB = {
  neutral: { eyeR: false, eyeL: false, mouth: 0 },
  blink: { eyeR: true, eyeL: true, mouth: 0 },
  mouthQuiet: { eyeR: false, eyeL: false, mouth: 1 },
  mouthLoud: { eyeR: false, eyeL: false, mouth: 2 },
};
const EXTRA_COLOURS = ['#000000', '#ffffff', '#3a1418', '#7a2530', '#d46a7e'];
const HEX_RE = /^#[0-9a-f]{6}$/i;

export class FaceEditor {
  constructor(app) {
    this.app = app;
    this.tab = 'blink';
    /** @type {'pencil'|'erase'|'pick'} */
    this.tool = 'pencil';
    this.color = '#3a1418';
    this.preview = true;
    this.open = false;
    this.hover = -1;
    this.cursor = 27;            // keyboard cursor cell (row 3, column 3)
    /** @type {string[]} */
    this.recent = [];
    this.history = new UndoStack(100);
    /** @type {ImageData|null} */
    this.faceImage = null;
    /** @type {HTMLCanvasElement} */
    this._tmp = document.createElement('canvas');
    /** @type {null | 'paint' | 'erase'} */
    this.mode = null;            // current drag (pointer held down)

    this.el = document.createElement('div');
    this.el.id = 'face-editor';
    this.el.className = 'hud';
    this.el.setAttribute('role', 'dialog');
    this.el.setAttribute('aria-label', T('Face editor'));
    // Our own fixed texts only, escaped anyway so a translation with a quote can't break the markup.
    const Te = (text) => esc(T(text));   // i18n-dynamic: every call below passes a literal
    this.el.innerHTML = `
      <div class="fe-head"><b>${Te('Face editor')}</b><span class="fe-sub">${Te('paint each expression')}</span><button class="fe-x" title="${Te('Close (Esc)')}" aria-label="${Te('Close the face editor')}">✕</button></div>
      <div class="fe-tabs" role="tablist">${FACE_STATES.map((s) => `<button role="tab" data-tab="${s.id}">${esc(faceLabel(s))}</button>`).join('')}</div>
      <p class="fe-help" aria-live="polite"></p>
      <div class="fe-canvas-wrap"><canvas width="${CELL * 8}" height="${CELL * 8}" tabindex="0" role="img"
        aria-label="${Te('8 by 8 face pixels. Arrow keys move, Space or Enter paints, Delete goes back to the skin, P picks the colour.')}"></canvas></div>
      <div class="fe-tools" role="toolbar" aria-label="${Te('Tools')}">
        <button data-tool="pencil" title="${Te('Paint (left click)')}">${Te('✏️ Paint')}</button>
        <button data-tool="erase" title="${Te('Back to skin (right click)')}">${Te('🧽 Use skin')}</button>
        <button data-tool="pick" title="${Te('Pick a colour (Alt + click)')}">${Te('💧 Pick')}</button>
        <input type="color" class="fe-color" title="${Te('Paint colour')}" aria-label="${Te('Paint colour')}">
      </div>
      <div class="fe-swatches" aria-label="${Te('Colours')}"></div>
      <div class="fe-row">
        <button class="fe-undo" title="${Te('Undo (Ctrl+Z)')}" aria-label="${Te('Undo')}">${Te('↶ Undo')}</button>
        <button class="fe-redo" title="${Te('Redo (Ctrl+Y or Ctrl+Shift+Z)')}" aria-label="${Te('Redo')}">${Te('↷ Redo')}</button>
        <select class="fe-copy" aria-label="${Te('Copy another face into this one')}"><option value="">${Te('Copy from…')}</option></select>
      </div>
      <div class="fe-row">
        <label><input type="checkbox" class="fe-preview" checked> ${Te('Show on model while editing')}</label>
        <button class="fe-clear">${Te('Clear this face')}</button>
      </div>
      <div class="fe-row">
        <span></span>
        <button class="fe-auto" title="${Te('Guess eyes and mouth from the skin again')}">${Te('Auto-generate')}</button>
      </div>
      <p class="fe-hint">${Te('Squares with a corner mark are painted for this face. Everything else comes from your skin.')}<br>${Te('Left click paints, right click goes back to the skin, Alt + click picks a colour. Ctrl+Z undoes.')}</p>`;
    document.body.appendChild(this.el);
    this.canvas = /** @type {HTMLCanvasElement} */ (this.el.querySelector('canvas'));
    this.ctx = /** @type {CanvasRenderingContext2D} */ (this.canvas.getContext('2d'));
    this.bind();
  }

  get patches() { return this.app.settings.face.patches; }

  /** @template {Element} T @param {string} sel @returns {T} */
  q(sel) { return /** @type {T} */ (/** @type {unknown} */ (this.el.querySelector(sel))); }
  /** @param {string} sel @returns {HTMLElement[]} */
  qa(sel) { return /** @type {HTMLElement[]} */ ([...this.el.querySelectorAll(sel)]); }

  bind() {
    this.q('.fe-x').addEventListener('click', () => this.toggle(false));
    for (const b of this.qa('[data-tab]')) b.addEventListener('click', () => { this.tab = b.dataset.tab; this.refresh(); });
    for (const b of this.qa('[data-tool]')) b.addEventListener('click', () => { this.tool = /** @type {any} */ (b.dataset.tool); this.refreshTools(); });
    const colour = /** @type {HTMLInputElement} */ (this.q('.fe-color'));
    colour.addEventListener('input', () => { this.color = colour.value; this.tool = 'pencil'; this.refreshTools(); });
    const prev = /** @type {HTMLInputElement} */ (this.q('.fe-preview'));
    prev.addEventListener('change', () => { this.preview = prev.checked; });
    this.q('.fe-clear').addEventListener('click', () => {
      if (!(this.patches[this.tab] || []).some(Boolean)) return;
      this.snapshot();
      this.patches[this.tab] = emptyPatch();
      this.changed();
    });
    this.q('.fe-undo').addEventListener('click', () => this.undo());
    this.q('.fe-redo').addEventListener('click', () => this.redo());
    const copy = /** @type {HTMLSelectElement} */ (this.q('.fe-copy'));
    copy.addEventListener('change', () => {
      const from = copy.value;
      copy.value = '';
      if (!from) return;
      this.snapshot();
      this.patches[this.tab] = [...(this.patches[from] || emptyPatch())];
      this.changed();
    });
    this.q('.fe-auto').addEventListener('click', () => {
      if (!this.app.settings.face.autoGenerated && !confirm(T('Replace all your painted faces with automatic ones? (Ctrl+Z undoes it.)'))) return;
      this.snapshot();
      this.app.regenerateFaces(true);
      this.refresh();
    });

    // Undo/redo shortcuts while the editor is open (not while typing in a field).
    window.addEventListener('keydown', (e) => {
      if (!this.open || !(e.ctrlKey || e.metaKey) || e.altKey) return;
      if (e.target instanceof HTMLInputElement && e.target.type !== 'color' && e.target.type !== 'checkbox') return;
      const k = e.key.toLowerCase();
      if (k === 'z' && !e.shiftKey) { e.preventDefault(); this.undo(); }
      else if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); this.redo(); }
    });

    const cellAt = (e) => {
      const r = this.canvas.getBoundingClientRect();
      if (!r.width || !r.height) return -1;
      const c = Math.floor(((e.clientX - r.left) / r.width) * 8), row = Math.floor(((e.clientY - r.top) / r.height) * 8);
      return c >= 0 && c < 8 && row >= 0 && row < 8 ? row * 8 + c : -1;
    };
    const endDrag = () => {
      if (this.mode && this.color && !this.recent.includes(this.color)) {
        this.recent.unshift(this.color);
        this.recent.length = Math.min(6, this.recent.length);
        this.refreshSwatches();
      }
      this.mode = null;
    };
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    this.canvas.addEventListener('pointerdown', (e) => {
      const i = cellAt(e);
      if (i < 0 || (e.button !== 0 && e.button !== 2)) return;
      this.cursor = i;
      if (e.altKey || this.tool === 'pick') { this.pick(i); return; }
      this.mode = e.button === 2 || this.tool === 'erase' ? 'erase' : 'paint';
      this.snapshot();   // one undo step per stroke, not per painted square
      try { this.canvas.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
      this.apply(i, this.mode);
    });
    this.canvas.addEventListener('pointermove', (e) => {
      const i = cellAt(e);
      if (i !== this.hover) { this.hover = i; this.draw(); }
      if (this.mode && i >= 0) this.apply(i, this.mode);
    });
    this.canvas.addEventListener('pointerup', endDrag);
    // Touch scrolling, a system dialog or a lost capture cancels the stroke: without this
    // the next hover would keep painting.
    this.canvas.addEventListener('pointercancel', endDrag);
    this.canvas.addEventListener('lostpointercapture', endDrag);
    this.canvas.addEventListener('pointerleave', () => { this.hover = -1; this.draw(); });

    // Keyboard painting, for people who can't (or prefer not to) use a mouse.
    this.canvas.addEventListener('keydown', (e) => {
      const move = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -8, ArrowDown: 8 }[e.key];
      if (move !== undefined) {
        const c = this.cursor % 8, r = this.cursor >> 3;
        const nc = Math.max(0, Math.min(7, c + (move === -1 ? -1 : move === 1 ? 1 : 0)));
        const nr = Math.max(0, Math.min(7, r + (move === -8 ? -1 : move === 8 ? 1 : 0)));
        this.cursor = nr * 8 + nc;
        this.hover = this.cursor;
        this.draw();
        e.preventDefault();
        return;
      }
      if (e.key === ' ' || e.key === 'Enter') { this.snapshot(); this.apply(this.cursor, this.tool === 'erase' ? 'erase' : 'paint'); e.preventDefault(); }
      else if (e.key === 'Delete' || e.key === 'Backspace') { this.snapshot(); this.apply(this.cursor, 'erase'); e.preventDefault(); }
      else if (e.key === 'p' || e.key === 'P') { this.pick(this.cursor); e.preventDefault(); }
    });
    this.canvas.addEventListener('focus', () => { this.hover = this.cursor; this.draw(); });
    this.canvas.addEventListener('blur', () => { this.hover = -1; this.draw(); });
  }

  /** Remember all four faces before a change (one undo step). */
  snapshot() {
    if (this.history.push(this.patches)) this.refreshHistory();
  }

  undo() {
    const prev = this.history.undo(this.patches);
    if (prev === undefined) return;
    this.app.settings.face.patches = prev;
    this.changed();
    this.app.toast(T('Undone'));
  }

  redo() {
    const next = this.history.redo(this.patches);
    if (next === undefined) return;
    this.app.settings.face.patches = next;
    this.changed();
  }

  apply(i, mode) {
    if (i < 0 || i > 63) return;
    const p = (this.patches[this.tab] ||= emptyPatch());
    const v = mode === 'erase' ? null : this.color;
    if (p[i] === v) return;
    p[i] = v;
    this.changed();
  }

  pick(i) {
    const img = this.faceImage;
    if (!img) return;
    const s = this.app.skin.scale;
    const c = i % 8, r = i >> 3;
    const k = ((r * s) * img.width + c * s) * 4;
    if (img.data[k + 3] < 16) { this.app.toast(T('That square is see-through: no colour to pick'), true); return; }
    this.color = '#' + [0, 1, 2].map((o) => img.data[k + o].toString(16).padStart(2, '0')).join('');
    this.tool = 'pencil';
    this.refreshTools();
  }

  changed() {
    this.app.settings.face.autoGenerated = false;
    this.app.avatar.invalidateFaces();
    this.app.save();
    this.refreshHistory();
    this.draw();
  }

  toggle(force) {
    this.open = force ?? !this.open;
    this.el.style.display = this.open ? 'block' : 'none';
    if (this.open) { this.refresh(); this.canvas.focus({ preventScroll: true }); }
    else this.mode = null;
  }

  /** While open with preview on, the model shows the face being edited. */
  previewState() { return this.open && this.preview ? STATE_FOR_TAB[this.tab] : null; }

  refresh() {
    if (!this.open) return;
    const state = FACE_STATES.find((s) => s.id === this.tab) ?? FACE_STATES[0];
    for (const b of this.qa('[data-tab]')) {
      const on = b.dataset.tab === this.tab;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', String(on));
    }
    this.q('.fe-help').textContent = T(state.help);   // i18n-dynamic: FACE_STATES texts are keys
    const copy = /** @type {HTMLSelectElement} */ (this.q('.fe-copy'));
    copy.replaceChildren(new Option(T('Copy from…'), ''), ...FACE_STATES.filter((s) => s.id !== this.tab).map((s) => new Option(T(s.label), s.id)));   // i18n-dynamic
    this.refreshTools();
    this.refreshSwatches();
    this.refreshHistory();
    this.draw();
  }

  refreshTools() {
    for (const b of this.qa('[data-tool]')) {
      const on = b.dataset.tool === this.tool;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
    }
    /** @type {HTMLInputElement} */ (this.q('.fe-color')).value = this.color;
  }

  refreshHistory() {
    /** @type {HTMLButtonElement} */ (this.q('.fe-undo')).disabled = !this.history.canUndo;
    /** @type {HTMLButtonElement} */ (this.q('.fe-redo')).disabled = !this.history.canRedo;
  }

  refreshSwatches() {
    const cols = [...new Set([...this.recent, ...facePalette(this.app.skin, this.app.settings.model.showOuter), ...EXTRA_COLOURS])]
      .filter((c) => HEX_RE.test(c)).slice(0, 20);
    const box = this.q('.fe-swatches');
    // Built with DOM calls (no HTML strings), so nothing in a colour value can inject markup.
    box.replaceChildren(...cols.map((c) => {
      const b = document.createElement('button');
      b.style.background = c;
      b.title = c;
      b.setAttribute('aria-label', `Colour ${c}`);
      b.addEventListener('click', () => { this.color = c; this.tool = 'pencil'; this.refreshTools(); });
      return b;
    }));
  }

  draw() {
    if (!this.open) return;
    const { skin, settings } = this.app;
    const s = skin.scale;
    const data = composeState(skin, settings, STATE_FOR_TAB[this.tab]);
    this.faceImage = visibleFace(data, s, settings.model.showOuter);
    const tmp = this._tmp;
    if (tmp.width !== 8 * s) tmp.width = tmp.height = 8 * s;
    tmp.getContext('2d')?.putImageData(this.faceImage, 0, 0);
    const ctx = this.ctx, W = CELL * 8;
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, W, W);
    ctx.drawImage(tmp, 0, 0, W, W);
    // Grid (one path for all lines)
    ctx.strokeStyle = 'rgba(0,0,0,0.35)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 1; i < 8; i++) {
      ctx.moveTo(i * CELL + 0.5, 0); ctx.lineTo(i * CELL + 0.5, W);
      ctx.moveTo(0, i * CELL + 0.5); ctx.lineTo(W, i * CELL + 0.5);
    }
    ctx.stroke();
    if (this.tab === 'blink') {
      ctx.strokeStyle = 'rgba(255,255,255,0.6)'; ctx.setLineDash([4, 4]);
      ctx.beginPath(); ctx.moveTo(W / 2, 0); ctx.lineTo(W / 2, W); ctx.stroke(); ctx.setLineDash([]);
    }
    // Corner marks on painted squares
    const p = this.patches?.[this.tab] || [];
    ctx.fillStyle = '#7fd4c4';
    ctx.beginPath();
    for (let i = 0; i < 64; i++) {
      if (!p[i]) continue;
      const x = (i % 8) * CELL, y = (i >> 3) * CELL;
      ctx.moveTo(x + CELL, y); ctx.lineTo(x + CELL, y + 10); ctx.lineTo(x + CELL - 10, y); ctx.closePath();
    }
    ctx.fill();
    if (this.hover >= 0) {
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
      ctx.strokeRect((this.hover % 8) * CELL + 1, (this.hover >> 3) * CELL + 1, CELL - 2, CELL - 2);
    }
  }
}

export { autoPatches };
