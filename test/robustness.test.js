// Waving with the elbow just out of the picture, frame-rate independent fades and
// mouth meters, and IndexedDB transactions that abort instead of completing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ArmFilter, ELBOW_MARGIN } from '../src/arms.js';
import { MouthGate, FaceMouthGate } from '../src/audio.js';
import { settings, bodySample } from './helpers.js';

/** A wave: hand up by the head, elbow pushed below the bottom edge of the picture. */
function waving(seq, t, elbowY) {
  const b = bodySample({ seq, t, left: { elbow: [0.2, 0.25, 0], wrist: [0.25, -0.05, 0] } });
  b.image[13] = { ...b.image[13], y: elbowY, visibility: 0.5 };   // subject-left elbow
  return b;
}

test('waving: an elbow slightly below the picture still counts (was "arms: out of view")', () => {
  const s = settings({ tracking: { mirror: false } });
  const f = new ArmFilter();
  let arms;
  for (let i = 0; i < 20; i++) arms = f.update(waving(i, i / 30, 1 + ELBOW_MARGIN * 0.6), s, 1 / 30);
  assert.equal(arms.left.seen, true, 'elbow 9% below the frame: tracked');
  const g = new ArmFilter();
  for (let i = 0; i < 20; i++) arms = g.update(waving(i, i / 30, 1.5), s, 1 / 30);
  assert.equal(arms.left.seen, false, 'elbow far outside: not trusted');
});

test('arm fade-in takes the same time at 30, 60 and 144 fps', () => {
  const s = settings({ tracking: { mirror: false } });
  const weightAfter = (fps, seconds) => {
    const f = new ArmFilter();
    let arms;
    // Tracking at 30 fps, rendering at `fps`.
    const frames = Math.round(seconds * fps);
    for (let i = 0; i < frames; i++) {
      const t = i / fps;
      arms = f.update(bodySample({ seq: Math.floor(t * 30), t: Math.floor(t * 30) / 30 }), s, 1 / fps);
    }
    return arms.left.w;
  };
  const w30 = weightAfter(30, 0.3), w60 = weightAfter(60, 0.3), w144 = weightAfter(144, 0.3);
  assert.ok(Math.abs(w30 - w60) < 0.08 && Math.abs(w60 - w144) < 0.08, `${w30} ${w60} ${w144}`);
});

test('mouth meters settle the same way at any frame rate', () => {
  const a = settings().audio;
  const run = (Gate, input, fps) => {
    const g = new Gate();
    for (let i = 0; i < fps; i++) g.update(input, a, (i * 1000) / fps, 1 / fps);   // one second
    return g;
  };
  const m30 = run(MouthGate, -30, 30), m144 = run(MouthGate, -30, 144);
  assert.ok(Math.abs(m30.talk - m144.talk) < 0.03, `${m30.talk} vs ${m144.talk}`);
  const f30 = run(FaceMouthGate, 0.3, 30), f144 = run(FaceMouthGate, 0.3, 144);
  assert.ok(Math.abs(f30.jaw - f144.jaw) < 0.01, `${f30.jaw} vs ${f144.jaw}`);
});

// ---- IndexedDB, with a minimal fake (Node has none).
function fakeIndexedDB({ abort = false } = {}) {
  const data = new Map();
  return {
    open() {
      const req = {};
      queueMicrotask(() => {
        const db = {
          objectStoreNames: { contains: () => true },
          close() {},
          transaction() {
            const t = { error: null };
            const store = {
              get(k) { const r = {}; queueMicrotask(() => { r.result = data.get(k); finish(); }); return r; },
              put(v, k) { const r = {}; queueMicrotask(() => { if (!abort) data.set(k, v); finish(); }); return r; },
              delete(k) { const r = {}; queueMicrotask(() => { data.delete(k); finish(); }); return r; },
            };
            const finish = () => {
              if (abort) { t.error = Object.assign(new Error('Quota exceeded'), { name: 'QuotaExceededError' }); t.onabort?.(); }
              else t.oncomplete?.();
            };
            t.objectStore = () => store;
            return t;
          },
        };
        req.result = db;
        req.onsuccess?.();
      });
      return req;
    },
  };
}

test('idb: values round-trip; an aborted transaction rejects instead of hanging', async () => {
  globalThis.indexedDB = fakeIndexedDB();
  const { idbGet, idbSet, idbDelete } = await import(`../src/idb.js?ok`);
  await idbSet('k', 'v');
  assert.equal(await idbGet('k'), 'v');
  await idbDelete('k');
  assert.equal(await idbGet('k'), null);

  globalThis.indexedDB = fakeIndexedDB({ abort: true });
  const settled = await Promise.race([
    idbSet('k', 'big').then(() => 'resolved', (e) => e.name),
    new Promise((r) => { setTimeout(() => r('hung'), 1000); }),
  ]);
  assert.equal(settled, 'QuotaExceededError');
  delete globalThis.indexedDB;
  assert.equal(await idbGet('k'), null, 'no IndexedDB at all: reads give null');
  await assert.rejects(idbSet('k', 'v'), /n’est pas disponible/);
});
