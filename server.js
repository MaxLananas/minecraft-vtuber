// Local server: serves the app, stores shared state, and relays live tracking
// from the control page (in your browser) to OBS overlay pages.
//
//   http://localhost:8417/          control page (webcam, mic, settings)
//   http://localhost:8417/overlay   OBS Browser Source (just the model, transparent)
//
// The webcam API only works on https:// or http://localhost, so the page has to be
// served, not opened as a file.
//
// Environment: PORT (default 8417), HOST (default 127.0.0.1: only this PC can connect),
// ALLOWED_HOSTS (extra host names allowed in the Host header, comma separated, e.g. a
// name you gave this PC on your network).
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm',
  '.task': 'application/octet-stream',
  '.tflite': 'application/octet-stream',
  '.map': 'application/json',
};
const MAX_BACKGROUND = 200e6;
const MAX_STATE = 30e6;
const MAX_CLIENTS = 64;           // a local app never needs more; stops runaway reconnect loops
const HELLO_TIMEOUT = 10000;      // sockets that never say who they are get dropped
const SKIN_RE = /^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/;
// Sent with every response. The camera/mic are only for this app's own pages.
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(self), microphone=(self), geolocation=()',
  'Cross-Origin-Resource-Policy': 'same-origin',
};

/**
 * What the browser may load. Everything else (server.js, package.json, data/, .git,
 * the rest of node_modules) answers 404, so nothing private is ever served.
 */
const PUBLIC = [
  /^\/index\.html$/,
  /^\/favicon\.(ico|png|svg)$/,
  /^\/src\/[\w./-]+\.(js|mjs|css|png|svg|json)$/,
  /^\/models\/[\w.-]+\.(task|tflite)$/,
  /^\/node_modules\/three\/(build|examples\/jsm)\/[\w./-]+\.js$/,
  /^\/node_modules\/lil-gui\/dist\/[\w.-]+\.(js|css)$/,
  /^\/node_modules\/@mediapipe\/tasks-vision\/(vision_bundle\.mjs|vision_bundle\.mjs\.map|wasm\/[\w.-]+\.(js|wasm))$/,
];

/** Decode a request path, or null if it's malformed (bad %-escapes, NUL bytes, ..). */
function parsePath(rawUrl) {
  let p;
  try { p = decodeURIComponent(new URL(rawUrl, 'http://x').pathname); } catch { return null; }
  if (p.includes('\0') || p.includes('\\') || p.split('/').includes('..')) return null;
  return p;
}

function isPublic(urlPath) { return PUBLIC.some((re) => re.test(urlPath)); }

/** Host name of a Host header ("localhost:8417" -> "localhost", "[::1]:80" -> "[::1]"). */
function hostName(host) {
  if (typeof host !== 'string' || !host) return '';
  try { return new URL(`http://${host}`).hostname.toLowerCase(); } catch { return ''; }
}
const isIp = (h) => /^\d{1,3}(\.\d{1,3}){3}$/.test(h) || /^\[[0-9a-f:.]+\]$/i.test(h);
const LOCAL_NAMES = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * DNS-rebinding guard: a web page can point its own domain name at 127.0.0.1 and then
 * talk to this server as if it were same-origin. Such requests carry that domain in the
 * Host header, so only localhost, plain IP addresses (LAN use) and names listed in
 * ALLOWED_HOSTS are answered.
 */
function allowedHost(host, extra = []) {
  const h = hostName(host);
  if (!h) return false;
  return LOCAL_NAMES.has(h) || isIp(h) || h.endsWith('.localhost') || extra.includes(h);
}

/**
 * Parse a Range header for a file of `size` bytes: { start, end } (inclusive),
 * null when absent/unsupported (send the whole file), or 'invalid' (416).
 */
function parseRange(header, size) {
  if (typeof header !== 'string' || !header.startsWith('bytes=') || header.includes(',')) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (m[1] === '' && m[2] === '')) return null;
  let start, end;
  if (m[1] === '') { const n = Number(m[2]); if (n === 0) return 'invalid'; start = Math.max(0, size - n); end = size - 1; }
  else { start = Number(m[1]); end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1); }
  if (!(start <= end) || start >= size) return 'invalid';
  return { start, end };
}

function createApp({ root = __dirname, dataDir = path.join(root, 'data'), port = 8417, log = console, allowedHosts = [], helloTimeout = HELLO_TIMEOUT } = {}) {
  const extraHosts = allowedHosts.map((h) => String(h).trim().toLowerCase()).filter(Boolean);
  const STATE_FILE = path.join(dataDir, 'state.json');
  const BG_FILE = path.join(dataDir, 'background.bin');
  const BG_META = path.join(dataDir, 'background.json');
  fs.mkdirSync(dataDir, { recursive: true });
  // Leftovers from a crash mid-upload.
  for (const f of fs.readdirSync(dataDir)) if (f.endsWith('.tmp')) fs.rm(path.join(dataDir, f), { force: true }, () => {});

  const tmpName = (file) => `${file}.${crypto.randomBytes(6).toString('hex')}.tmp`;

  /** Small in-memory response. HEAD gets the same headers (with the real length) and no body. */
  function send(res, code, body = '', type = 'text/plain; charset=utf-8') {
    if (res.headersSent) { res.destroy(); return; }
    const noBody = code === 204 || code === 304;
    const buf = noBody ? Buffer.alloc(0) : Buffer.from(body);
    /** @type {Record<string, string | number>} */
    const headers = { ...SECURITY_HEADERS, 'Cache-Control': 'no-store' };
    if (!noBody) { headers['Content-Type'] = type; headers['Content-Length'] = buf.length; }
    res.writeHead(code, headers);
    res.end(res.req?.method === 'HEAD' ? undefined : buf);
  }

  /**
   * Static file with revalidation (ETag / Last-Modified -> 304) and byte ranges
   * (browsers seek and loop background videos with Range requests).
   */
  function serveFile(req, res, file, type, cache = 'no-cache') {
    fs.stat(file, (err, stat) => {
      if (err || !stat.isFile()) return send(res, 404, 'Not found');
      const etag = `W/"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
      const headers = {
        ...SECURITY_HEADERS, 'Content-Type': type, 'Cache-Control': cache,
        ETag: etag, 'Last-Modified': stat.mtime.toUTCString(), 'Accept-Ranges': 'bytes',
      };
      const inm = req.headers['if-none-match'];
      const ims = Date.parse(req.headers['if-modified-since'] || '');
      if (inm ? inm.split(',').some((t) => t.trim() === etag) : ims >= Math.floor(stat.mtimeMs / 1000) * 1000) {
        res.writeHead(304, headers);
        return res.end();
      }
      let range = parseRange(req.headers.range, stat.size);
      // If-Range: only honour the range when the file is still the same one.
      if (range && req.headers['if-range'] && req.headers['if-range'] !== etag) range = null;
      if (range === 'invalid') {
        res.writeHead(416, { ...SECURITY_HEADERS, 'Content-Range': `bytes */${stat.size}`, 'Cache-Control': 'no-store' });
        return res.end();
      }
      if (range) {
        res.writeHead(206, { ...headers, 'Content-Length': range.end - range.start + 1, 'Content-Range': `bytes ${range.start}-${range.end}/${stat.size}` });
      } else res.writeHead(200, { ...headers, 'Content-Length': stat.size });
      if (req.method === 'HEAD') return res.end();
      const stream = fs.createReadStream(file, range ? { start: range.start, end: range.end } : undefined);
      stream.on('error', () => res.destroy());
      res.on('close', () => stream.destroy());   // client went away: stop reading
      stream.pipe(res);
    });
  }

  // The shared state lives in memory and on disk. The control page only sends the skin
  // when it changes (a skin is ~10-100 kB; settings change on every slider move).
  let state = null;
  try { state = cleanState(JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'))); } catch { state = null; }
  if (fs.existsSync(STATE_FILE) && !state) log.warn?.('data/state.json was unreadable or invalid; starting with no shared settings.');

  // ---- Saving state: atomic (temp file + rename), one write at a time, latest wins.
  let stateWriting = false, statePending = null, lastSaved = null;
  /** @type {(() => void)[]} */
  let idleWaiters = [];
  const stateIdle = () => (stateWriting ? new Promise((r) => { idleWaiters.push(r); }) : Promise.resolve());
  function saveState(json) {
    if (json === lastSaved && !stateWriting) return;   // nothing changed: no disk write

    if (stateWriting) { statePending = json; return; }
    stateWriting = true;
    const tmp = tmpName(STATE_FILE);
    fs.writeFile(tmp, json, (err) => {
      const done = (e) => {
        if (e) { log.warn?.(`Could not save settings: ${e.message}`); fs.rm(tmp, { force: true }, () => {}); }
        else lastSaved = json;
        stateWriting = false;
        if (statePending !== null) { const next = statePending; statePending = null; saveState(next); return; }
        const w = idleWaiters; idleWaiters = []; for (const r of w) r();
      };
      if (err) return done(err);
      fs.rename(tmp, STATE_FILE, done);
    });
  }

  // ---- Shared background image/video (raw bytes + content type)
  let bgVersion = 0;
  // Its content type, read from disk once and then kept in memory (null = no background).
  /** @type {string | null} */
  let bgType = null;
  try {
    const meta = JSON.parse(fs.readFileSync(BG_META, 'utf8'));
    bgType = typeof meta?.type === 'string' && MEDIA_TYPE_RE.test(meta.type) ? meta.type : 'application/octet-stream';
  } catch { bgType = null; }
  function handleBackground(req, res) {
    if (req.method === 'GET' || req.method === 'HEAD') {
      if (!bgType) return send(res, 204);   // no background (not an error)
      return serveFile(req, res, BG_FILE, bgType, 'no-store');
    }
    if (req.method === 'PUT') {
      const type = String(req.headers['content-type'] || '').split(';')[0].trim();
      if (!MEDIA_TYPE_RE.test(type)) return send(res, 415, 'Only images and videos');
      const declared = Number(req.headers['content-length']);
      if (declared > MAX_BACKGROUND) { send(res, 413, 'Too large'); req.resume(); return; }
      const version = ++bgVersion;
      const tmp = tmpName(BG_FILE);   // own temp file: two uploads at once can't mix
      const out = fs.createWriteStream(tmp);
      let size = 0, failed = false;
      const fail = (code, msg) => {
        if (failed) return;
        failed = true;
        req.unpipe(out);
        out.destroy();
        fs.rm(tmp, { force: true }, () => {});
        send(res, code, msg);
        req.resume();   // drain so the connection can answer
      };
      req.on('data', (chunk) => { size += chunk.length; if (size > MAX_BACKGROUND) fail(413, 'Too large'); });
      // 'aborted' is deprecated: a request closed before it completed was interrupted.
      req.on('close', () => { if (!req.complete) fail(400, 'Upload interrupted'); });
      req.on('error', () => fail(400, 'Upload failed'));
      out.on('error', (e) => fail(500, `Could not save: ${e.message}`));
      out.on('finish', () => {
        if (failed) return;
        if (size === 0) return fail(400, 'Empty file');
        if (version !== bgVersion) { fs.rm(tmp, { force: true }, () => {}); return send(res, 409, 'A newer background replaced this one'); }
        fs.rename(tmp, BG_FILE, (err) => {
          if (err) { fs.rm(tmp, { force: true }, () => {}); return send(res, 500, `Could not save: ${err.message}`); }
          fs.writeFile(BG_META, JSON.stringify({ type, size, updated: Date.now() }), (e2) => {
            if (e2) return send(res, 500, `Could not save: ${e2.message}`);
            bgType = type;
            broadcast({ type: 'background' });
            send(res, 204);
          });
        });
      });
      req.pipe(out);
      return;
    }
    if (req.method === 'DELETE') {
      bgVersion++;
      bgType = null;
      fs.rm(BG_FILE, { force: true }, () => fs.rm(BG_META, { force: true }, () => {
        broadcast({ type: 'background' });
        send(res, 204);
      }));
      return;
    }
    send(res, 405, 'Method not allowed');
  }

  /**
   * Is a request's Origin one of our own pages? localhost on our port, or exactly the
   * host the request was sent to (the page opened from this PC's LAN address).
   */
  function allowedOrigin(origin, requirePresent = false, host = '') {
    if (!origin) return !requirePresent;   // OBS and same-page requests may omit it
    try {
      const u = new URL(origin);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
      if (LOCAL_NAMES.has(u.hostname) && Number(u.port || (u.protocol === 'https:' ? 443 : 80)) === app.port) return true;
      return !!host && u.host.toLowerCase() === String(host).toLowerCase() && allowedHost(host, extraHosts);
    } catch { return false; }
  }

  function handle(req, res) {
    if (!allowedHost(req.headers.host, extraHosts)) return send(res, 421, 'Nom d’hôte inconnu. Ouvrez l’application depuis http://localhost (ou définissez ALLOWED_HOSTS).\nUnknown host name. Open the app from http://localhost (or set ALLOWED_HOSTS).');
    let urlPath = parsePath(req.url);
    if (urlPath === null) return send(res, 400, 'Bad request');
    // Writes only from our own pages (blocks other websites from changing your setup).
    if (req.method !== 'GET' && req.method !== 'HEAD' && !allowedOrigin(req.headers.origin, true, req.headers.host)) return send(res, 403, 'Forbidden');
    if (urlPath === '/api/state') {
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed');
      if (!state) return send(res, 204);   // nothing saved yet (not an error)
      return send(res, 200, req.method === 'HEAD' ? '' : JSON.stringify(state), 'application/json');
    }
    if (urlPath === '/api/background') return handleBackground(req, res);
    if (urlPath === '/api/health') {
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed');
      return send(res, 200, JSON.stringify({ ok: true, clients: wss.clients.size, uptime: Math.round(process.uptime()) }), 'application/json');
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed');
    if (urlPath === '/' || urlPath === '/overlay' || urlPath === '/overlay/') urlPath = '/index.html';
    if (!isPublic(urlPath)) return send(res, 404, 'Not found');
    const file = path.join(root, urlPath);
    if (!file.startsWith(root + path.sep)) return send(res, 404, 'Not found');
    const cache = urlPath.startsWith('/models/') || urlPath.startsWith('/node_modules/') ? 'public, max-age=3600' : 'no-cache';
    serveFile(req, res, file, TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream', cache);
  }

  const server = http.createServer((req, res) => {
    try { handle(req, res); } catch (e) { log.error?.(e); send(res, 500, 'Server error'); }
  });
  server.on('clientError', (err, socket) => { if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\n\r\n'); });

  // ---- Live relay
  const wss = new WebSocketServer({
    server,
    path: '/ws',
    maxPayload: MAX_STATE,
    verifyClient: ({ origin, req }) => allowedHost(req.headers.host, extraHosts) && allowedOrigin(origin, false, req.headers.host) && wss.clients.size < MAX_CLIENTS,
  });
  // ws re-emits the HTTP server's errors (EADDRINUSE…). Without a listener that's an
  // uncaught exception, even though listen() already reports it.
  wss.on('error', () => {});

  function broadcast(msg, except, role) {
    const data = typeof msg === 'string' ? msg : JSON.stringify(msg);
    for (const c of wss.clients) {
      if (c === except || c.readyState !== 1 || (role && c.role !== role)) continue;
      // A stalled overlay (OBS frozen) must not make the server buffer poses forever.
      if (c.bufferedAmount > 4e6 && data.length < 4096) continue;
      c.send(data);
    }
  }
  const count = (role) => { let n = 0; for (const c of wss.clients) if (c.role === role) n++; return n; };
  function announce() {
    broadcast({ type: 'overlays', count: count('overlay') }, null, 'control');
    broadcast({ type: 'controls', count: count('control') }, null, 'control');
  }

  wss.on('connection', (ws) => {
    ws.role = 'unknown';
    ws.alive = true;
    const helloT = setTimeout(() => { if (ws.role === 'unknown') ws.terminate(); }, helloTimeout);
    helloT.unref?.();
    ws.on('pong', () => { ws.alive = true; });
    ws.on('error', () => {});
    ws.on('message', (raw, isBinary) => {
      if (isBinary) return;
      let msg;
      try { msg = JSON.parse(raw); } catch { return; }
      if (!msg || typeof msg !== 'object') return;
      switch (msg.type) {
        case 'hello':
          if (ws.role !== 'unknown') return;   // a role is chosen once per connection
          clearTimeout(helloT);
          ws.role = msg.role === 'overlay' ? 'overlay' : 'control';
          announce();
          break;
        case 'state': {          // full settings + skin from the control page: save and pass on
          const st = cleanState(msg.state);
          if (ws.role !== 'control' || !st) return;
          state = { ...(state || {}), ...st };
          saveState(JSON.stringify(state));
          // Overlays get the cleaned copy, never the raw message.
          broadcast({ type: 'state', state: st }, ws, 'overlay');
          break;
        }
        case 'pose':            // live tracking, many times a second: just pass on
        case 'camera':
          if (ws.role === 'control') broadcast(raw.toString(), ws, 'overlay');
          break;
      }
    });
    ws.on('close', () => { clearTimeout(helloT); if (ws.role !== 'unknown') announce(); });
  });

  // Drop connections that died without saying so (sleep, network change).
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.alive) { ws.terminate(); continue; }
      ws.alive = false;
      try { ws.ping(); } catch { /* closing */ }
    }
  }, 15000);
  heartbeat.unref?.();

  const app = {
    server, wss, port,
    listen(host = '127.0.0.1') {
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => {
          server.off('error', reject);
          app.port = server.address().port;
          resolve(app.port);
        });
      });
    },
    /** Stop: drop clients, stop listening, and wait for the last settings write to finish. */
    close() {
      clearInterval(heartbeat);
      for (const c of wss.clients) c.terminate();
      return new Promise((resolve) => { wss.close(); server.close(() => resolve()); server.closeAllConnections?.(); })
        .then(stateIdle);
    },
  };
  return app;
}

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const MEDIA_TYPE_RE = /^(image|video)\/[\w.+-]+$/;

/**
 * The shared state as the server keeps it: { settings: object, skin?: data-URL PNG }.
 * Anything else (arrays, bad skins, extra fields) is dropped. Returns null when unusable.
 * @param {any} st
 */
function cleanState(st) {
  if (!isPlainObject(st) || !isPlainObject(st.settings)) return null;
  /** @type {{ settings: object, skin?: string }} */
  const out = { settings: st.settings };
  if (typeof st.skin === 'string' && SKIN_RE.test(st.skin)) out.skin = st.skin;
  return out;
}

module.exports = { createApp, parsePath, isPublic, allowedHost, parseRange, hostName, cleanState };

if (require.main === module) {
  const rawPort = process.env.PORT;
  const port = rawPort === undefined || rawPort === '' ? 8417 : Number(rawPort);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    console.error(`\n  PORT doit être un nombre entier de 0 à 65535, 0 = n’importe quel port libre (reçu « ${rawPort} »).\n`);
    process.exit(1);
  }
  const host = process.env.HOST || '127.0.0.1';
  const allowedHosts = (process.env.ALLOWED_HOSTS || '').split(',');
  const app = createApp({ port, allowedHosts });
  app.listen(host).then((p) => {
    console.log('\n  Minecraft VTuber est lancé');
    console.log(`    Page de contrôle (à ouvrir dans Chrome/Edge) :  http://localhost:${p}`);
    console.log(`    Adresse de la source navigateur OBS :          http://localhost:${p}/overlay`);
    if (host !== '127.0.0.1' && host !== 'localhost') console.log(`    À l’écoute sur ${host} : les autres appareils de votre réseau peuvent aussi l’ouvrir.`);
    console.log('  (Ctrl+C pour arrêter)\n');
  }, (err) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`\n  Le port ${port} est déjà utilisé : Minecraft VTuber tourne sans doute déjà.`);
      console.error(`  Ouvrez http://localhost:${port} dans votre navigateur, ou fermez d’abord l’autre fenêtre.`);
      console.error(`  (Pour un autre port : set PORT=8418 avant de lancer.)\n`);
    } else console.error(`\n  Impossible de démarrer le serveur : ${err.message}\n`);
    process.exitCode = 1;
  });
  let stopping = false;
  const stop = () => {
    if (stopping) process.exit(0);   // second Ctrl+C: quit now
    stopping = true;
    app.close().then(() => process.exit(0));
    setTimeout(() => process.exit(0), 2000).unref();
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
