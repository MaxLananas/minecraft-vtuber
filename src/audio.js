// Microphone volume -> mouth state (closed / talking / loud).
import { SupersededError } from './errors.js';
import { approach } from './filters.js';

export class Mic {
  constructor() {
    /** @type {MediaStream|null} */ this.stream = null;
    /** @type {AudioContext|null} */ this.ctx = null;
    /** @type {AnalyserNode|null} */ this.analyser = null;
    /** @type {Float32Array<ArrayBuffer>|null} */ this.buf = null;
    this.token = 0;              // bumped by every start/stop: cancels a start waiting for permission
    /** @type {null | (() => void)} */ this.onEnded = null;
  }

  get running() { return !!this.stream; }

  /** Returns the device actually used ('' = default). */
  async start(deviceId, noiseSuppression = true) {
    const token = ++this.token;
    this.stop();
    const constraints = (id) => ({
      audio: {
        deviceId: id ? { exact: id } : undefined,
        echoCancellation: false,
        noiseSuppression,
        autoGainControl: false,   // keeps the thresholds meaningful
      },
      video: false,
    });
    let stream, used = deviceId || '';
    try {
      stream = await navigator.mediaDevices.getUserMedia(constraints(deviceId));
    } catch (e) {
      // The chosen microphone is gone: use the default one.
      if (!deviceId || (e.name !== 'OverconstrainedError' && e.name !== 'NotFoundError')) throw e;
      stream = await navigator.mediaDevices.getUserMedia(constraints(''));
      used = '';
    }
    if (token !== this.token) {   // stopped/restarted while waiting for permission
      for (const t of stream.getTracks()) t.stop();
      throw new SupersededError('Microphone');
    }
    try {
      this.ctx = new AudioContext();
      const src = this.ctx.createMediaStreamSource(stream);
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 1024;
      src.connect(this.analyser);
      this.buf = new Float32Array(this.analyser.fftSize);
    } catch (e) {
      for (const t of stream.getTracks()) t.stop();
      this.ctx?.close().catch(() => {});
      this.ctx = this.analyser = null;
      throw e;
    }
    this.stream = stream;
    stream.getAudioTracks()[0]?.addEventListener('ended', () => { if (this.stream === stream) this.onEnded?.(); });
    // Browsers keep audio suspended until the user interacts with the page.
    if (this.ctx.state === 'suspended') {
      const ctx = this.ctx;
      const resume = () => { if (this.ctx === ctx && ctx.state === 'suspended') ctx.resume().catch(() => {}); };
      window.addEventListener('pointerdown', resume, { once: true });
      window.addEventListener('keydown', resume, { once: true });
    }
    return used;
  }

  /** Stop, and also cancel a start() that is still waiting for permission. */
  cancel() {
    this.token++;
    this.stop();
  }

  stop() {
    if (this.stream) for (const t of this.stream.getTracks()) t.stop();
    if (this.ctx && this.ctx.state !== 'closed') this.ctx.close().catch(() => {});
    this.stream = this.ctx = this.analyser = null;
  }

  get suspended() { return this.ctx?.state === 'suspended'; }

  /** Current loudness in dBFS (−100 … 0). */
  levelDb() {
    if (!this.analyser) return -100;
    this.analyser.getFloatTimeDomainData(this.buf);
    return rmsDb(this.buf);
  }

  static async devices() {
    return (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput');
  }
}

/** RMS level of audio samples in dBFS, floored at −100. */
export function rmsDb(buf) {
  let sum = 0;
  for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
  const db = 20 * Math.log10(Math.sqrt(sum / Math.max(1, buf.length)) || 1e-10);
  return Number.isFinite(db) ? Math.max(-100, Math.min(0, db)) : -100;
}

/** Opens instantly, but only closes (or drops a level) after holdMs, so it doesn't flicker. */
function applyHold(gate, target, holdMs, now) {
  if (target >= gate.level || now >= gate.holdUntil) {
    gate.level = target;
    if (target > 0) gate.holdUntil = now + holdMs;
  }
  return gate.level;
}

/** Microphone dB level -> mouth level 0 (closed) / 1 (talking) / 2 (loud). */
export class MouthGate {
  constructor() { this.level = 0; this.holdUntil = 0; this.talk = 0; this.db = -100; }

  update(rawDb, a, now, dt) {
    const db = (Number.isFinite(rawDb) ? rawDb : -100) + a.gain;
    // Fast attack, slower release on the displayed level.
    this.db = db > this.db ? db : this.db + (db - this.db) * approach(dt, 12);
    const loud = Math.max(a.loudDb, a.quietDb);   // a "loud" mark below "talking" would skip talking
    applyHold(this, db >= loud ? 2 : db >= a.quietDb ? 1 : 0, a.holdMs, now);
    // 0..1 "how much are you talking" for head bob.
    const t = Math.max(0, Math.min(1, (this.db - a.quietDb) / Math.max(6, loud - a.quietDb + 10)));
    this.talk += (t - this.talk) * approach(dt, 15);
    return this.level;
  }
}

/** Face-tracked mouth openness (0..1, see mouthOpenness) -> mouth level. */
export class FaceMouthGate {
  constructor() { this.level = 0; this.holdUntil = 0; this.talk = 0; this.jaw = 0; }

  update(jaw, a, now, dt) {
    if (!Number.isFinite(jaw)) jaw = 0;
    this.jaw += (jaw - this.jaw) * approach(dt, 25);
    const loud = Math.max(a.faceLoud, a.faceQuiet);
    applyHold(this, this.jaw >= loud ? 2 : this.jaw >= a.faceQuiet ? 1 : 0, a.holdMs, now);
    const t = Math.max(0, Math.min(1, (this.jaw - a.faceQuiet) / Math.max(0.05, loud - a.faceQuiet)));
    this.talk += (t - this.talk) * approach(dt, 15);
    return this.level;
  }
}
