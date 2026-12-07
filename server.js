// Local server: serves the app, stores shared state, and relays live tracking
// from the control page (in your browser) to OBS overlay pages.
//
//   http://localhost:8417/          control page (webcam, mic, settings)
//   http://localhost:8417/overlay   OBS Browser Source (just the model, transparent)
//
// The webcam API only works on https:// or http://localhost, so the page has to be
// served, not opened as a file.
//
// Environment: PORT (default 8417), HOST (default 127.0.0.1: only this PC can connect).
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
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
  '.task': 'application/octet-stream',
  '.tflite': 'application/octet-stream',
  '.map': 'application/json',
};
const MAX_BACKGROUND = 200e6;
const MAX_STATE = 30e6;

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

function createApp({ root = __dirname, dataDir = path.join(root, 'data'), port = 8417, log = console } = {}) {
  const STATE_FILE = path.join(dataDir, 'state.json');
  const BG_FILE = path.join(dataDir, 'background.bin');
  const BG_META = path.join(dataDir, 'background.json');
  fs.mkdirSync(dataDir, { recursive: true });
  // Leftovers from a crash mid-upload.
  for (const f of fs.readdirSync(dataDir)) if (f.endsWith('.tmp')) fs.rm(path.join(dataDir, f), { force: true }, () => {});

  const tmpName = (file) => `${file}.${crypto.randomBytes(6).toString('hex')}.tmp`;

  function send(res, code, body = '', type = 'text/plain; charset=utf-8') {
    if (res.headersSent) { res.destroy(); return; }
    res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    res.end(body);
  }

  function serveFile(req, res, file, type, cache = 'no-cache') {
    fs.stat(file, (err, stat) => {
      if (err || !stat.isFile()) return send(res, 404, 'Not found');
      res.writeHead(200, { 'Content-Type': type, 'Content-Length': stat.size, 'Cache-Control': cache, 'X-Content-Type-Options': 'nosniff' });
      if (req.method === 'HEAD') return res.end();
      const stream = fs.createReadStream(file);
      stream.on('error', () => res.destroy());
      stream.pipe(res);
    });
  }

  // The shared state lives in memory and on disk. The control page only sends the skin
  // when it changes (a skin is ~10-100 kB; settings change on every slider move).
  let state = null;
  try { state = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); } catch { state = null; }

  // ---- Saving state: atomic (temp file + rename), one write at a time, latest wins.
  let stateWriting = false, statePending = null;
  function saveState(json) {
    if (stateWriting) { statePending = json; return; }
    stateWriting = true;
    const tmp = tmpName(STATE_FILE);
    fs.writeFile(tmp, json, (err) => {
      const done = (e) => {
        if (e) { log.warn?.(`Could not save settings: ${e.message}`); fs.rm(tmp, { force: true }, () => {}); }
        stateWriting = false;
        if (statePending !== null) { const next = statePending; statePending = null; saveState(next); }
      };
      if (err) return done(err);
      fs.rename(tmp, STATE_FILE, done);
    });
  }

  // ---- Shared background image/video (raw bytes + content type)
  let bgVersion = 0;
  function handleBackground(req, res) {
    if (req.method === 'GET' || req.method === 'HEAD') {
      let meta;
      try { meta = JSON.parse(fs.readFileSync(BG_META, 'utf8')); } catch { return send(res, 204); }   // no background (not an error)
      const type = typeof meta.type === 'string' && /^(image|video)\/[\w.+-]+$/.test(meta.type) ? meta.type : 'application/octet-stream';
      return serveFile(req, res, BG_FILE, type, 'no-store');
    }
    if (req.method === 'PUT') {
      const type = String(req.headers['content-type'] || '').split(';')[0].trim();
      if (!/^(image|video)\/[\w.+-]+$/.test(type)) return send(res, 415, 'Only images and videos');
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
      req.on('aborted', () => fail(400, 'Upload interrupted'));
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
      fs.rm(BG_FILE, { force: true }, () => fs.rm(BG_META, { force: true }, () => {
        broadcast({ type: 'background' });
        send(res, 204);
      }));
      return;
    }
    send(res, 405, 'Method not allowed');
  }

  function allowedOrigin(origin, requirePresent = false) {
    if (!origin) return !requirePresent;   // OBS and same-page requests may omit it
    try {
      const u = new URL(origin);
      return (u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '[::1]') && Number(u.port || 80) === app.port;
    } catch { return false; }
  }

  function handle(req, res) {
    let urlPath = parsePath(req.url);
    if (urlPath === null) return send(res, 400, 'Bad request');
    // Writes only from our own pages (blocks other websites from changing your setup).
    if (req.method !== 'GET' && req.method !== 'HEAD' && !allowedOrigin(req.headers.origin, true)) return send(res, 403, 'Forbidden');
    if (urlPath === '/api/state') {
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed');
      if (!state) return send(res, 204);   // nothing saved yet (not an error)
      return send(res, 200, req.method === 'HEAD' ? '' : JSON.stringify(state), 'application/json');
    }
    if (urlPath === '/api/background') return handleBackground(req, res);
    if (urlPath === '/api/health') return send(res, 200, JSON.stringify({ ok: true, clients: wss.clients.size }), 'application/json');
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
    verifyClient: ({ origin }) => allowedOrigin(origin),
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
    ws.on('pong', () => { ws.alive = true; });
    ws.on('error', () => {});
    ws.on('message', (raw, isBinary) => {
      if (isBinary) return;
      let msg;
      try { msg = JSON.parse(raw); } catch { return; }
      if (!msg || typeof msg !== 'object') return;
      switch (msg.type) {
        case 'hello':
          ws.role = msg.role === 'overlay' ? 'overlay' : 'control';
          announce();
          break;
        case 'state': {          // full settings + skin from the control page: save and pass on
          const st = msg.state;
          if (ws.role !== 'control' || !st || typeof st !== 'object' || typeof st.settings !== 'object' || !st.settings) return;
          state = { ...(state || {}), settings: st.settings };
          if (typeof st.skin === 'string') state.skin = st.skin;
          saveState(JSON.stringify(state));
          broadcast(raw.toString(), ws, 'overlay');
          break;
        }
        case 'pose':            // live tracking, many times a second: just pass on
        case 'camera':
          if (ws.role === 'control') broadcast(raw.toString(), ws, 'overlay');
          break;
      }
    });
    ws.on('close', () => { if (ws.role !== 'unknown') announce(); });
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
    close() {
      clearInterval(heartbeat);
      for (const c of wss.clients) c.terminate();
      return new Promise((resolve) => { wss.close(); server.close(() => resolve()); });
    },
  };
  return app;
}

module.exports = { createApp, parsePath, isPublic };

if (require.main === module) {
  const port = Number(process.env.PORT) || 8417;
  const host = process.env.HOST || '127.0.0.1';
  const app = createApp({ port });
  app.listen(host).then((p) => {
    console.log('\n  Minecraft VTuber running');
    console.log(`    Control page (open in Chrome/Edge):  http://localhost:${p}`);
    console.log(`    OBS Browser Source URL:              http://localhost:${p}/overlay`);
    console.log('  (Ctrl+C to stop)\n');
  }, (err) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`\n  Port ${port} is already in use: Minecraft VTuber is probably already running.`);
      console.error(`  Open http://localhost:${port} in your browser, or close the other window first.`);
      console.error(`  (To use another port: set PORT=8418 before starting.)\n`);
    } else console.error(`\n  Could not start the server: ${err.message}\n`);
    process.exitCode = 1;
  });
  const stop = () => { app.close().then(() => process.exit(0)); setTimeout(() => process.exit(0), 2000).unref(); };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
