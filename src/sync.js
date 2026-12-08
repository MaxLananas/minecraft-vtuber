// Talks to the local server: shared state (settings + skin), the shared background
// file, and a WebSocket that streams live tracking from the control page to OBS overlays.
import { T } from './i18n.js';

const API_TIMEOUT = 8000;   // a hung server must not keep the page on "Loading…" forever
const timeout = (ms) => (typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(ms) : undefined);

export async function fetchState() {
  try {
    const r = await fetch('/api/state', { cache: 'no-store', signal: timeout(API_TIMEOUT) });
    return r.status === 200 ? await r.json() : null;   // 204 = nothing saved yet
  } catch { return null; }
}

export async function fetchBackground() {
  try {
    const r = await fetch('/api/background', { cache: 'no-store', signal: timeout(60000) });
    if (r.status !== 200) return null;   // 204 = no background
    const blob = await r.blob();
    return blob.size ? blob : null;
  } catch { return null; }
}

/** Human explanation of an upload refusal. */
export function uploadError(status) {
  if (status === 413) return T('file too large (200 MB maximum)');
  if (status === 415) return T('only images and videos can be used');
  if (status === 409) return T('a newer background replaced it');
  if (status === 403) return T('refused: open the page from http://localhost');
  return T('error {status}', { status });
}

/** Share a background file with OBS overlays (through the server). */
export async function uploadBackground(blob) {
  let r;
  try { r = await fetch('/api/background', { method: 'PUT', headers: { 'Content-Type': blob.type }, body: blob }); }
  catch { throw new Error(T('the server is not reachable')); }
  if (r.status === 409) return;   // superseded by a newer upload: not a failure
  if (!r.ok) throw new Error(T('Server refused the background ({reason})', { reason: uploadError(r.status) }));
}

/** Remove the shared background. Resolves false when the server couldn't be reached. */
export async function deleteBackground() {
  try { const r = await fetch('/api/background', { method: 'DELETE', signal: timeout(API_TIMEOUT) }); return r.ok; }
  catch { return false; }
}

/** Reconnect delay after `attempt` failures: 0.5 s, 1 s, 2 s … capped at 10 s, with jitter. */
export function backoff(attempt, random = Math.random) {
  const base = Math.min(10000, 500 * 2 ** Math.min(attempt, 8));
  return Math.round(base * (0.8 + random() * 0.4));
}

/**
 * Auto-reconnecting WebSocket link. role: 'control' | 'overlay'.
 * @param {'control'|'overlay'} role
 * @param {(msg: any) => void} onMessage
 * @param {{ url?: string, WebSocketImpl?: any }} [opts]  (tests pass a fake WebSocket)
 */
export class Link {
  constructor(role, onMessage, { url, WebSocketImpl = globalThis.WebSocket } = /** @type {{ url?: string, WebSocketImpl?: any }} */ ({})) {
    this.role = role;
    this.onMessage = onMessage;
    this.url = url ?? `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
    this.WS = WebSocketImpl;
    this.ws = null;
    this.connected = false;
    this.attempt = 0;
    this.closed = false;
    /** @type {any} */ this._retryT = 0;
    // Back online / tab visible again after sleep: reconnect now instead of waiting
    // out the backoff (which may have grown to 10 s).
    this._wake = () => { if (!this.closed && !this.connected) { this.attempt = 0; clearTimeout(this._retryT); this.connect(); } };
    globalThis.addEventListener?.('online', this._wake);
    globalThis.document?.addEventListener?.('visibilitychange', () => { if (!globalThis.document.hidden) this._wake(); });
    this.connect();
  }

  connect() {
    if (this.closed) return;
    // Don't open a second socket while one is still connecting.
    if (this.ws && (this.ws.readyState === 0 || this.ws.readyState === 1)) return;
    let ws;
    try { ws = new this.WS(this.url); } catch (e) { console.warn('WebSocket failed', e); return this.retry(); }
    this.ws = ws;
    ws.onopen = () => {
      this.connected = true; this.attempt = 0;
      ws.send(JSON.stringify({ type: 'hello', role: this.role }));
      this.emit({ type: 'open' });
    };
    ws.onmessage = (e) => {
      let msg;
      try { msg = JSON.parse(e.data); } catch { return; }
      if (msg && typeof msg === 'object' && typeof msg.type === 'string') this.emit(msg);
    };
    ws.onerror = () => {};   // onclose follows and handles the retry
    ws.onclose = () => {
      if (this.ws !== ws) return;
      const was = this.connected;
      this.connected = false;
      if (was) this.emit({ type: 'closed' });
      this.retry();
    };
  }

  retry() {
    if (this.closed) return;
    clearTimeout(this._retryT);
    this._retryT = setTimeout(() => this.connect(), backoff(this.attempt++));
  }

  emit(msg) {
    try { this.onMessage(msg); } catch (err) { console.warn('Link handler failed', err); }
  }

  send(msg) {
    if (this.ws?.readyState !== 1) return false;
    try { this.ws.send(typeof msg === 'string' ? msg : JSON.stringify(msg)); return true; } catch { return false; }
  }

  close() {
    this.closed = true;
    clearTimeout(this._retryT);
    globalThis.removeEventListener?.('online', this._wake);
    this.ws?.close();
  }
}

const r4 = (v) => Math.round(v * 1e4) / 1e4;

/** Pose -> compact JSON-able object (quaternions as arrays). t: sender clock (ms). */
export function packPose(p, t = performance.now(), seq = 0) {
  const arm = (a) => a && { q: a.q.toArray().map(r4), qe: a.qe.toArray().map(r4), w: r4(a.w), seen: !!a.seen };
  return {
    type: 'pose', t: Math.round(t * 10) / 10, seq,
    headYaw: r4(p.headYaw), headPitch: r4(p.headPitch), headRoll: r4(p.headRoll), lean: r4(p.lean),
    blinkL: !!p.blinkL, blinkR: !!p.blinkR, mouthLevel: p.mouthLevel | 0, talk: r4(p.talk || 0),
    arms: p.arms && { left: arm(p.arms.left), right: arm(p.arms.right) },
    torso: p.torso && { yaw: r4(p.torso.yaw), roll: r4(p.torso.roll), w: r4(p.torso.w) },
  };
}
