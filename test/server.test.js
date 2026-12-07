import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { createApp, parsePath, isPublic } = require('../server.js');
const WebSocket = require('ws');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

let app, base, origin, dataDir;
const quiet = { warn() {}, error() {} };

before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcvt-'));
  app = createApp({ root: ROOT, dataDir, port: 0, log: quiet });
  const port = await app.listen('127.0.0.1');
  base = `http://127.0.0.1:${port}`;
  origin = `http://localhost:${port}`;
});
after(async () => { await app.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

/** Raw HTTP request (fetch refuses some malformed URLs before sending them). */
function raw(reqLine, headers = '') {
  return new Promise((resolve, reject) => {
    const s = net.connect(new URL(base).port, '127.0.0.1');
    let data = '';
    s.on('data', (d) => { data += d; });
    s.on('end', () => resolve(data));
    s.on('error', reject);
    s.write(`${reqLine}\r\nHost: localhost\r\nConnection: close\r\n${headers}\r\n`);
  });
}

test('parsePath / isPublic', () => {
  assert.equal(parsePath('/a%20b'), '/a b');
  assert.equal(parsePath('/%E0%A4%A'), null);
  assert.equal(parsePath('/x%00y'), null);
  assert.equal(parsePath('/src/../server.js'), '/server.js', 'URL normalises dot segments');
  assert.equal(parsePath('/%2e%2e/etc/passwd'), '/etc/passwd', 'normalised: cannot climb out of the root');
  assert.ok(isPublic('/src/main.js'));
  assert.ok(isPublic('/models/face_landmarker.task'));
  assert.ok(!isPublic('/server.js'));
  assert.ok(!isPublic('/package.json'));
  assert.ok(!isPublic('/node_modules/ws/index.js'));
  assert.ok(!isPublic('/data/state.json'));
  assert.ok(!isPublic('/.git/config'));
});

test('malformed URL answers 400 and the server keeps running (was a crash)', async () => {
  const res = await raw('GET /%E0%A4%A HTTP/1.1');
  assert.match(res, /^HTTP\/1.1 400/);
  const ok = await fetch(`${base}/`);
  assert.equal(ok.status, 200);
});

test('only the app itself is served', async () => {
  for (const p of ['/', '/overlay', '/index.html', '/src/main.js', '/node_modules/three/build/three.module.js', '/node_modules/lil-gui/dist/lil-gui.esm.js']) {
    const r = await fetch(base + p);
    assert.equal(r.status, 200, p);
    await r.arrayBuffer();
  }
  for (const p of ['/server.js', '/package.json', '/node_modules/ws/index.js', '/data/state.json', '/.git/HEAD', '/start.bat', '/src/../server.js']) {
    const r = await fetch(base + p);
    assert.equal(r.status, 404, p);
    await r.arrayBuffer();
  }
  const js = await fetch(`${base}/src/main.js`);
  assert.match(js.headers.get('content-type'), /javascript/);
  assert.equal(js.headers.get('x-content-type-options'), 'nosniff');
});

test('HEAD works without a body', async () => {
  const r = await fetch(`${base}/index.html`, { method: 'HEAD' });
  assert.equal(r.status, 200);
  assert.ok(Number(r.headers.get('content-length')) > 100);
});

test('writes need our own origin', async () => {
  const blob = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' });
  let r = await fetch(`${base}/api/background`, { method: 'PUT', body: blob, headers: { 'Content-Type': 'image/png' } });
  assert.equal(r.status, 403, 'no origin');
  r = await fetch(`${base}/api/background`, { method: 'PUT', body: blob, headers: { 'Content-Type': 'image/png', Origin: 'https://evil.example' } });
  assert.equal(r.status, 403, 'foreign origin');
});

test('background upload, download, replace, delete', async () => {
  const put = (bytes, type = 'image/png') => fetch(`${base}/api/background`, { method: 'PUT', body: new Uint8Array(bytes), headers: { 'Content-Type': type, Origin: origin } });
  assert.equal((await put([1, 2, 3])).status, 204);
  let r = await fetch(`${base}/api/background`);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'image/png');
  assert.deepEqual([...new Uint8Array(await r.arrayBuffer())], [1, 2, 3]);
  assert.equal((await put([9], 'text/html')).status, 415);
  assert.equal((await put([])).status, 400, 'empty file refused');
  r = await fetch(`${base}/api/background`, { method: 'DELETE', headers: { Origin: origin } });
  assert.equal(r.status, 204);
  assert.equal((await fetch(`${base}/api/background`)).status, 204, 'no background: 204, not an error');
  assert.deepEqual(fs.readdirSync(dataDir).filter((f) => f.endsWith('.tmp')), [], 'no temp files left');
});

test('concurrent uploads: the last one wins, no mixed file, no crash', async () => {
  const put = (fill) => fetch(`${base}/api/background`, { method: 'PUT', body: new Uint8Array(200000).fill(fill), headers: { 'Content-Type': 'image/png', Origin: origin } });
  const res = await Promise.all([put(1), put(2), put(3)]);
  assert.ok(res.every((r) => r.status === 204 || r.status === 409), res.map((r) => r.status).join());
  const got = new Uint8Array(await (await fetch(`${base}/api/background`)).arrayBuffer());
  assert.equal(got.length, 200000);
  assert.ok(got.every((v) => v === got[0]), 'not a mix of two uploads');
  assert.deepEqual(fs.readdirSync(dataDir).filter((f) => f.endsWith('.tmp')), []);
});

test('oversized upload declared up front is refused immediately', async () => {
  const res = await raw('PUT /api/background HTTP/1.1', `Origin: ${origin}\r\nContent-Type: image/png\r\nContent-Length: 999999999999\r\n`);
  assert.match(res, /^HTTP\/1.1 413/);
});

test('interrupted upload leaves no temp file and the server keeps working', async () => {
  await new Promise((resolve) => {
    const s = net.connect(new URL(base).port, '127.0.0.1');
    s.write(`PUT /api/background HTTP/1.1\r\nHost: localhost\r\nOrigin: ${origin}\r\nContent-Type: image/png\r\nContent-Length: 100000\r\n\r\n`);
    s.write(Buffer.alloc(1000));
    setTimeout(() => { s.destroy(); resolve(); }, 50);
  });
  await new Promise((r) => { setTimeout(r, 100); });
  assert.deepEqual(fs.readdirSync(dataDir).filter((f) => f.endsWith('.tmp')), []);
  assert.equal((await fetch(`${base}/`)).status, 200);
});

function connect(role) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${base.replace('http', 'ws')}/ws`, { origin });
    ws.msgs = [];
    ws.on('message', (d) => ws.msgs.push(JSON.parse(d)));
    ws.on('open', () => { ws.send(JSON.stringify({ type: 'hello', role })); resolve(ws); });
    ws.on('error', reject);
  });
}
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
async function until(fn, ms = 2000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (fn()) return true; await wait(10); }
  return false;
}

test('websocket: foreign origins refused', async () => {
  await assert.rejects(new Promise((resolve, reject) => {
    const ws = new WebSocket(`${base.replace('http', 'ws')}/ws`, { origin: 'https://evil.example' });
    ws.on('open', resolve); ws.on('error', reject);
  }));
});

test('websocket relay: poses go control -> overlay only; counts announced', async () => {
  const control = await connect('control');
  const overlay = await connect('overlay');
  assert.ok(await until(() => control.msgs.some((m) => m.type === 'overlays' && m.count === 1)));
  control.send(JSON.stringify({ type: 'pose', t: 1, headYaw: 0.5 }));
  assert.ok(await until(() => overlay.msgs.some((m) => m.type === 'pose')));
  overlay.send(JSON.stringify({ type: 'pose', t: 2, headYaw: 9 }));   // overlays can't drive anything
  control.send('not json');
  control.send(JSON.stringify(null));
  await wait(50);
  assert.equal(control.msgs.filter((m) => m.type === 'pose').length, 0);
  overlay.close();
  assert.ok(await until(() => control.msgs.some((m) => m.type === 'overlays' && m.count === 0)));
  control.close();
});

test('state: saved, skin kept when later messages omit it, served back', async () => {
  const control = await connect('control');
  const overlay = await connect('overlay');
  control.send(JSON.stringify({ type: 'state', state: { settings: { a: 1 }, skin: 'data:image/png;base64,AAA=' } }));
  control.send(JSON.stringify({ type: 'state', state: { settings: { a: 2 } } }));
  control.send(JSON.stringify({ type: 'state', state: { nope: 1 } }));   // invalid: ignored
  assert.ok(await until(() => overlay.msgs.filter((m) => m.type === 'state').length === 2));
  const st = await (await fetch(`${base}/api/state`)).json();
  assert.deepEqual(st.settings, { a: 2 });
  assert.equal(st.skin, 'data:image/png;base64,AAA=');
  assert.ok(await until(() => { try { return JSON.parse(fs.readFileSync(path.join(dataDir, 'state.json'), 'utf8')).settings.a === 2; } catch { return false; } }));
  control.close(); overlay.close();
});

test('a second control page is announced (they would fight over OBS)', async () => {
  const a = await connect('control');
  const b = await connect('control');
  assert.ok(await until(() => a.msgs.some((m) => m.type === 'controls' && m.count === 2)));
  a.close(); b.close();
});

test('port already in use: listen rejects with EADDRINUSE instead of crashing', async () => {
  const port = Number(new URL(base).port);
  const other = createApp({ root: ROOT, dataDir, port, log: quiet });
  await assert.rejects(other.listen('127.0.0.1'), { code: 'EADDRINUSE' });
  await other.close();
});
