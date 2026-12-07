// Server hardening: Host header (DNS rebinding), LAN origins, caching, byte ranges,
// state validation, WebSocket limits and a clean shutdown.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { createApp, allowedHost, parseRange, hostName } = require('../server.js');
const WebSocket = require('ws');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

let app, base, port, origin, dataDir;
const quiet = { warn() {}, error() {} };
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
async function until(fn, ms = 2000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (fn()) return true; await wait(10); }
  return false;
}

before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcvt-sec-'));
  app = createApp({ root: ROOT, dataDir, port: 0, log: quiet, allowedHosts: ['vtuber-pc'], helloTimeout: 150 });
  port = await app.listen('127.0.0.1');
  base = `http://127.0.0.1:${port}`;
  origin = `http://localhost:${port}`;
});
after(async () => { await app.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

/** Raw request with full control over the headers (fetch forbids setting Host). */
function raw(reqLine, headers) {
  return new Promise((resolve, reject) => {
    const s = net.connect(port, '127.0.0.1');
    let data = '';
    s.on('data', (d) => { data += d; });
    s.on('end', () => resolve(data));
    s.on('error', reject);
    s.write(`${reqLine}\r\n${headers}Connection: close\r\n\r\n`);
  });
}

test('hostName / allowedHost', () => {
  assert.equal(hostName('localhost:8417'), 'localhost');
  assert.equal(hostName('[::1]:80'), '[::1]');
  assert.equal(hostName('Evil.Example:1'), 'evil.example');
  assert.equal(hostName(''), '');
  assert.equal(hostName(undefined), '');
  for (const h of ['localhost:1', '127.0.0.1:8417', '[::1]:8417', '192.168.1.20:8417', 'app.localhost:1']) assert.ok(allowedHost(h), h);
  for (const h of ['evil.example', 'attacker.com:8417', '', undefined, 'localhost.evil.com']) assert.ok(!allowedHost(h), String(h));
  assert.ok(allowedHost('vtuber-pc:8417', ['vtuber-pc']), 'ALLOWED_HOSTS');
});

test('DNS rebinding: an unknown Host name is refused (421), known ones served', async () => {
  let res = await raw('GET /api/state HTTP/1.1', 'Host: attacker.example:8417\r\n');
  assert.match(res, /^HTTP\/1.1 421/);
  res = await raw('GET / HTTP/1.1', `Host: localhost:${port}\r\n`);
  assert.match(res, /^HTTP\/1.1 200/);
  res = await raw('GET / HTTP/1.1', `Host: vtuber-pc:${port}\r\n`);
  assert.match(res, /^HTTP\/1.1 200/, 'name from ALLOWED_HOSTS');
});

test('a page opened from the LAN address may write to its own server', async () => {
  const lan = `192.168.1.20:${port}`;
  let res = await raw('DELETE /api/background HTTP/1.1', `Host: ${lan}\r\nOrigin: http://${lan}\r\n`);
  assert.match(res, /^HTTP\/1.1 204/, 'same origin as the Host');
  res = await raw('DELETE /api/background HTTP/1.1', `Host: ${lan}\r\nOrigin: http://192.168.1.99:${port}\r\n`);
  assert.match(res, /^HTTP\/1.1 403/, 'another machine');
  res = await raw('DELETE /api/background HTTP/1.1', `Host: localhost:${port}\r\nOrigin: file://\r\n`);
  assert.match(res, /^HTTP\/1.1 403/, 'file: pages');
});

test('security headers on every response', async () => {
  for (const p of ['/', '/api/state', '/nope']) {
    const r = await fetch(base + p);
    await r.arrayBuffer();
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff', p);
    assert.equal(r.headers.get('referrer-policy'), 'no-referrer', p);
    assert.match(r.headers.get('permissions-policy') ?? '', /camera=\(self\)/, p);
  }
});

test('static files revalidate with ETag / Last-Modified (304)', async () => {
  const r = await fetch(`${base}/index.html`);
  await r.text();
  const etag = r.headers.get('etag');
  assert.ok(etag, 'has an ETag');
  assert.ok(r.headers.get('last-modified'));
  const again = await fetch(`${base}/index.html`, { headers: { 'If-None-Match': etag } });
  assert.equal(again.status, 304);
  const since = await fetch(`${base}/index.html`, { headers: { 'If-Modified-Since': r.headers.get('last-modified') } });
  assert.equal(since.status, 304);
  const changed = await fetch(`${base}/index.html`, { headers: { 'If-None-Match': 'W/"other"' } });
  assert.equal(changed.status, 200);
  await changed.text();
});

test('parseRange', () => {
  assert.deepEqual(parseRange('bytes=0-9', 100), { start: 0, end: 9 });
  assert.deepEqual(parseRange('bytes=90-', 100), { start: 90, end: 99 });
  assert.deepEqual(parseRange('bytes=-10', 100), { start: 90, end: 99 });
  assert.deepEqual(parseRange('bytes=50-500', 100), { start: 50, end: 99 }, 'end clamped');
  assert.equal(parseRange('bytes=100-', 100), 'invalid');
  assert.equal(parseRange('bytes=9-1', 100), 'invalid');
  assert.equal(parseRange('bytes=-0', 100), 'invalid');
  assert.equal(parseRange(undefined, 100), null);
  assert.equal(parseRange('items=0-1', 100), null);
  assert.equal(parseRange('bytes=0-1,5-6', 100), null, 'multi-range: whole file');
});

test('byte ranges on the background (video seeking/looping)', async () => {
  const bytes = new Uint8Array(1000).map((_, i) => i % 256);
  const put = await fetch(`${base}/api/background`, { method: 'PUT', body: bytes, headers: { 'Content-Type': 'video/mp4', Origin: origin } });
  assert.equal(put.status, 204);
  const r = await fetch(`${base}/api/background`, { headers: { Range: 'bytes=10-19' } });
  assert.equal(r.status, 206);
  assert.equal(r.headers.get('content-range'), 'bytes 10-19/1000');
  assert.deepEqual([...new Uint8Array(await r.arrayBuffer())], [...bytes.slice(10, 20)]);
  const bad = await fetch(`${base}/api/background`, { headers: { Range: 'bytes=5000-' } });
  assert.equal(bad.status, 416);
  await bad.arrayBuffer();
  const full = await fetch(`${base}/api/background`);
  assert.equal(full.headers.get('accept-ranges'), 'bytes');
  assert.equal((await full.arrayBuffer()).byteLength, 1000);
});

test('/api/health: GET only', async () => {
  const r = await fetch(`${base}/api/health`);
  const j = await r.json();
  assert.equal(j.ok, true);
  assert.equal(typeof j.uptime, 'number');
  const post = await fetch(`${base}/api/health`, { method: 'POST', headers: { Origin: origin } });
  assert.equal(post.status, 405);
  await post.arrayBuffer();
});

function connect(role) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${base.replace('http', 'ws')}/ws`, { origin });
    ws.msgs = [];
    ws.on('message', (d) => ws.msgs.push(JSON.parse(d)));
    ws.on('open', () => { if (role) ws.send(JSON.stringify({ type: 'hello', role })); resolve(ws); });
    ws.on('error', reject);
  });
}

test('state: arrays and bad skins are not accepted', async () => {
  const control = await connect('control');
  control.send(JSON.stringify({ type: 'state', state: { settings: { ok: 1 }, skin: 'data:image/png;base64,QUJD' } }));
  assert.ok(await until(() => { try { return JSON.parse(fs.readFileSync(path.join(dataDir, 'state.json'), 'utf8')).settings.ok === 1; } catch { return false; } }));
  control.send(JSON.stringify({ type: 'state', state: { settings: [1, 2, 3] } }));
  control.send(JSON.stringify({ type: 'state', state: { settings: { ok: 2 }, skin: 'javascript:alert(1)' } }));
  await wait(100);
  const st = await (await fetch(`${base}/api/state`)).json();
  assert.deepEqual(st.settings, { ok: 2 }, 'the array was ignored');
  assert.equal(st.skin, 'data:image/png;base64,QUJD', 'the bad skin was ignored, the old one kept');
  control.close();
});

test('a socket that never says hello is dropped', async () => {
  const ws = await connect(null);
  const closed = new Promise((r) => { ws.on('close', r); });
  assert.ok(await Promise.race([closed.then(() => true), wait(2000).then(() => false)]), 'closed by the server');
});

test('close() waits for the last settings write', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcvt-close-'));
  const a = createApp({ root: ROOT, dataDir: dir, port: 0, log: quiet });
  const p = await a.listen('127.0.0.1');
  const ws = await new Promise((resolve, reject) => {
    const s = new WebSocket(`ws://127.0.0.1:${p}/ws`, { origin: `http://localhost:${p}` });
    s.on('open', () => { s.send(JSON.stringify({ type: 'hello', role: 'control' })); resolve(s); });
    s.on('error', reject);
  });
  ws.send(JSON.stringify({ type: 'state', state: { settings: { last: true } } }));
  await wait(30);
  await a.close();
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf8')).settings.last, true);
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.endsWith('.tmp')), []);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('HEAD answers carry Content-Length and no body', async () => {
  const res = await raw('HEAD /api/health HTTP/1.1', `Host: localhost:${port}\r\n`);
  const [head, body] = res.split('\r\n\r\n');
  assert.match(head, /^HTTP\/1.1 200/);
  const len = Number(head.match(/content-length: (\d+)/i)?.[1]);
  assert.ok(len > 0, 'length of the body a GET would send');
  assert.equal(body, '', 'no body on HEAD');
  const get = await raw('GET /api/health HTTP/1.1', `Host: localhost:${port}\r\n`);
  assert.equal(Buffer.byteLength(get.split('\r\n\r\n')[1]), Number(get.match(/content-length: (\d+)/i)?.[1]));
});

test('a socket cannot change its role after hello; overlays get the cleaned state', async () => {
  const overlay = await connect('overlay');
  const sneaky = await connect('overlay');
  // An overlay trying to become a control page to push settings is ignored.
  sneaky.send(JSON.stringify({ type: 'hello', role: 'control' }));
  sneaky.send(JSON.stringify({ type: 'state', state: { settings: { hijacked: true } } }));
  await wait(100);
  const st = await (await fetch(`${base}/api/state`)).json();
  assert.notEqual(st.settings.hijacked, true);
  const control = await connect('control');
  await wait(50);
  control.send(JSON.stringify({ type: 'state', state: { settings: { v: 3 }, skin: 'nope', extra: 'x' } }));
  assert.ok(await until(() => overlay.msgs.some((m) => m.type === 'state')));
  const got = overlay.msgs.find((m) => m.type === 'state');
  assert.deepEqual(got.state, { settings: { v: 3 } }, 'bad skin and unknown fields stripped');
  for (const w of [overlay, sneaky, control]) w.close();
});

test('state on disk is validated at startup', async () => {
  const { cleanState } = require('../server.js');
  assert.equal(cleanState(null), null);
  assert.equal(cleanState([1]), null);
  assert.equal(cleanState({ settings: [1] }), null);
  assert.deepEqual(cleanState({ settings: {}, skin: 'x', junk: 1 }), { settings: {} });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcvt-boot-'));
  fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify([1, 2, 3]));
  const warnings = [];
  const a = createApp({ root: ROOT, dataDir: dir, port: 0, log: { warn: (m) => warnings.push(m), error() {} } });
  const p = await a.listen('127.0.0.1');
  const r = await fetch(`http://127.0.0.1:${p}/api/state`);
  assert.equal(r.status, 204, 'a corrupt file is treated as no state');
  assert.ok(warnings.some((w) => /invalid/.test(w)));
  await a.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('background type survives a restart without re-reading per request', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcvt-bg-'));
  let a = createApp({ root: ROOT, dataDir: dir, port: 0, log: quiet });
  let p = await a.listen('127.0.0.1');
  const put = await fetch(`http://127.0.0.1:${p}/api/background`, { method: 'PUT', headers: { 'Content-Type': 'video/webm', Origin: `http://localhost:${p}` }, body: Buffer.from('abcdef') });
  assert.equal(put.status, 204);
  await a.close();
  a = createApp({ root: ROOT, dataDir: dir, port: 0, log: quiet });
  p = await a.listen('127.0.0.1');
  const r = await fetch(`http://127.0.0.1:${p}/api/background`);
  assert.equal(r.headers.get('content-type'), 'video/webm');
  assert.equal(await r.text(), 'abcdef');
  const del = await fetch(`http://127.0.0.1:${p}/api/background`, { method: 'DELETE', headers: { Origin: `http://localhost:${p}` } });
  assert.equal(del.status, 204);
  assert.equal((await fetch(`http://127.0.0.1:${p}/api/background`)).status, 204);
  await a.close();
  fs.rmSync(dir, { recursive: true, force: true });
});
