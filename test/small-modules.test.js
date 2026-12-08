// errors.js, devices.js, undo.js, timing.js, skin size rules, background URL safety.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SupersededError, isSuperseded, errorMessage } from '../src/errors.js';
import { deviceOptions } from '../src/devices.js';
import { UndoStack } from '../src/undo.js';
import { frameTime } from '../src/timing.js';
import { skinSizeProblem, MAX_SKIN_WIDTH } from '../src/skin.js';
import { safeBackgroundUrl, cssUrl } from '../src/background.js';
import { smoothstep } from '../src/filters.js';
import { uploadError } from '../src/sync.js';

test('SupersededError is recognised and named like a DOM abort', () => {
  const e = new SupersededError('Camera');
  assert.ok(e instanceof Error);
  assert.equal(e.name, 'AbortError');
  assert.match(e.message, /Camera start was superseded/);
  assert.ok(isSuperseded(e));
  assert.ok(!isSuperseded(new Error('x')));
  assert.ok(!isSuperseded(null));
  assert.ok(!isSuperseded('superseded'));
});

test('errorMessage never throws, whatever was thrown', () => {
  assert.equal(errorMessage(new Error('boom')), 'boom');
  assert.equal(errorMessage(new TypeError('')), 'TypeError');
  assert.equal(errorMessage('text'), 'text');
  assert.equal(errorMessage({ a: 1 }), '{"a":1}');
  assert.equal(errorMessage(undefined), 'undefined');
  const cyclic = {}; cyclic.self = cyclic;
  assert.equal(errorMessage(cyclic), '[object Object]');
});

test('deviceOptions: duplicates kept apart, unlabelled numbered, saved device kept', () => {
  const o = deviceOptions([
    { deviceId: 'a', label: 'USB Camera' },
    { deviceId: 'b', label: 'USB Camera' },
    { deviceId: 'c', label: '' },
    { deviceId: 'a', label: 'USB Camera' },   // listed twice by the browser
    { deviceId: '', label: 'no id' },
  ], 'Default camera', 'Camera', 'gone');
  assert.deepEqual(o, {
    'Default camera': '',
    'USB Camera': 'a',
    'USB Camera (2)': 'b',
    'Camera 3': 'c',
    'Saved camera (not connected)': 'gone',
  });
  assert.deepEqual(deviceOptions([], 'Default microphone', 'Microphone'), { 'Default microphone': '' });
  assert.deepEqual(Object.values(deviceOptions([{ deviceId: 'x', label: 'Mic' }], 'D', 'Microphone', 'x')), ['', 'x'], 'connected saved device not duplicated');
});

test('UndoStack: undo, redo, limit, no duplicate snapshots, new change clears redo', () => {
  const h = new UndoStack(3);
  assert.ok(!h.canUndo && !h.canRedo);
  assert.equal(h.undo({ v: 0 }), undefined);
  h.push({ v: 1 });
  assert.equal(h.push({ v: 1 }), false, 'same snapshot twice is stored once');
  h.push({ v: 2 });
  assert.deepEqual(h.undo({ v: 3 }), { v: 2 });
  assert.deepEqual(h.redo({ v: 2 }), { v: 3 });
  assert.deepEqual(h.undo({ v: 3 }), { v: 2 });
  h.push({ v: 9 });
  assert.ok(!h.canRedo, 'a new change drops the redo history');
  for (let i = 0; i < 10; i++) h.push({ i });
  assert.equal(h.past.length, 3, 'limited');
  const snap = { a: [1] };
  h.push(snap); snap.a.push(2);
  assert.deepEqual(h.undo({}), { a: [1] }, 'snapshots are copies');
  h.clear();
  assert.ok(!h.canUndo);
});

test('frameTime: uses the capture time when plausible, always increasing', () => {
  assert.equal(frameTime(990, 1000, 900), 990, 'capture time used');
  assert.equal(frameTime(0, 1000, 900), 1000, 'unknown: processing time');
  assert.equal(frameTime(1500, 1000, 900), 1000, 'in the future: ignored');
  assert.equal(frameTime(500, 1000, 400), 1000, 'too old: ignored');
  assert.equal(frameTime(950, 1000, 960), 1000, 'not after the previous frame: ignored');
  assert.ok(frameTime(0, 1000, 1000) > 1000, 'never repeats');
  let last = 0;
  for (let i = 0; i < 100; i++) { const t = frameTime(i % 3 ? 1000 + i * 33 - 5 : 0, 1000 + i * 33, last); assert.ok(t > last); last = t; }
});

test('skinSizeProblem', () => {
  for (const [w, h] of [[64, 64], [64, 32], [128, 128], [128, 64], [MAX_SKIN_WIDTH, MAX_SKIN_WIDTH]]) assert.equal(skinSizeProblem(w, h), '', `${w}x${h}`);
  assert.match(skinSizeProblem(0, 0), /pas un skin Minecraft/, 'a 0×0 image (broken file) was accepted before');
  assert.match(skinSizeProblem(32, 32), /pas un skin Minecraft/);
  assert.match(skinSizeProblem(64, 48), /pas un skin Minecraft/);
  assert.match(skinSizeProblem(100, 100), /pas un skin Minecraft/);
  assert.match(skinSizeProblem(NaN, 64), /pas un skin Minecraft/);
  assert.match(skinSizeProblem(2048, 2048), /trop grand/);
});

test('background URLs: only web, blob and data images/videos; CSS-escaped', () => {
  assert.equal(safeBackgroundUrl(' https://x.test/a.png '), 'https://x.test/a.png');
  assert.equal(safeBackgroundUrl('http://x.test/a.mp4'), 'http://x.test/a.mp4');
  assert.equal(safeBackgroundUrl('blob:http://localhost/123'), 'blob:http://localhost/123');
  assert.equal(safeBackgroundUrl('data:image/png;base64,AAA'), 'data:image/png;base64,AAA');
  for (const bad of ['javascript:alert(1)', 'file:///c:/x.png', 'data:text/html,hi', '', null, 42]) assert.equal(safeBackgroundUrl(bad), '', String(bad));
  assert.equal(cssUrl('a"b\\c\nd'), 'url("a%22b%5Cc%0Ad")');
  assert.equal(cssUrl('https://x.test/a b.png'), 'url("https://x.test/a b.png")');
});

test('smoothstep with equal edges is a step, not NaN', () => {
  assert.equal(smoothstep(0.5, 0.5, 0.4), 0);
  assert.equal(smoothstep(0.5, 0.5, 0.6), 1);
  assert.equal(smoothstep(0, 1, 0.5), 0.5);
});

test('uploadError explains the common refusals', () => {
  assert.match(uploadError(413), /trop gros/);
  assert.match(uploadError(415), /images et les vidéos/);
  assert.match(uploadError(403), /localhost/);
  assert.match(uploadError(500), /500/);
});

test('typeFromName: files without a MIME type get one from their extension', async () => {
  const { typeFromName } = await import('../src/background.js');
  assert.equal(typeFromName('clip.MOV'), 'video/quicktime');
  assert.equal(typeFromName('a.b.webm'), 'video/webm');
  assert.equal(typeFromName('photo.jpeg'), 'image/jpeg');
  assert.equal(typeFromName('notes.txt'), '');
  assert.equal(typeFromName(''), '');
  assert.equal(typeFromName(undefined), '');
});
