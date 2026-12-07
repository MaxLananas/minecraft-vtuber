// Talks to the local server: shared state (settings + skin), the shared background
// file, and a WebSocket that streams live tracking from the control page to OBS overlays.

export async function fetchState() {
  try {
    const r = await fetch('/api/state', { cache: 'no-store' });
    return r.status === 200 ? await r.json() : null;   // 204 = nothing saved yet
  } catch { return null; }
}

export async function fetchBackground() {
  try {
    const r = await fetch('/api/background', { cache: 'no-store' });
    if (r.status !== 200) return null;   // 204 = no background
    const blob = await r.blob();
    return blob.size ? blob : null;
  } catch { return null; }
}

export async function uploadBackground(blob) {
  const r = await fetch('/api/background', { method: 'PUT', headers: { 'Content-Type': blob.type }, body: blob });
  if (!r.ok) throw new Error(`Server refused the background (${r.status}${r.status === 413 ? ': file too large' : ''})`);
}

export async function deleteBackground() {
  await fetch('/api/background', { method: 'DELETE' }).catch(() => {});
}

/** Reconnect delay after `attempt` failures: 0.5 s, 1 s, 2 s … capped at 10 s, with jitter. */
export function backoff(attempt, random = Math.random) {
  const base = Math.min(10000, 500 * 2 ** Math.min(attempt, 8));
  return Math.round(base * (0.8 + random() * 0.4));
}

/** Auto-reconnecting WebSocket link. role: 'control' | 'overlay'. */
export class Link {
  constructor(role, onMessage, { url, WebSocketImpl = globalThis.WebSocket } = {}) {
    this.role = role;
    this.onMessage = onMessage;
    this.url = url ?? `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
    this.WS = WebSocketImpl;
    this.ws = null;
    this.connected = false;
    this.attempt = 0;
    this.closed = false;
    this.connect();
  }

  connect() {
    if (this.closed) return;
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

  close() { this.closed = true; clearTimeout(this._retryT); this.ws?.close(); }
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
