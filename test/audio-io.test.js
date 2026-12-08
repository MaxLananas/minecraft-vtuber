import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MouthGate, FaceMouthGate, rmsDb } from '../src/audio.js';
import { parseSettingsFile } from '../src/settings-io.js';
import { DEFAULTS } from '../src/settings.js';

const A = () => DEFAULTS().audio;

test('rmsDb: silence, full scale, garbage', () => {
  assert.equal(rmsDb(new Float32Array(512)), -100);
  const full = new Float32Array(512).fill(1);
  assert.ok(Math.abs(rmsDb(full)) < 1e-6);
  const half = new Float32Array(512).fill(0.5);
  assert.ok(Math.abs(rmsDb(half) + 6.02) < 0.01);
  assert.equal(rmsDb(new Float32Array(0)), -100);
  assert.equal(rmsDb([NaN, NaN]), -100);
});

test('MouthGate: levels, hold, and NaN input', () => {
  const g = new MouthGate(), a = A();
  assert.equal(g.update(-90, a, 0, 0.016), 0);
  assert.equal(g.update(-35, a, 16, 0.016), 1);
  assert.equal(g.update(-10, a, 32, 0.016), 2);
  assert.equal(g.update(-90, a, 48, 0.016), 2, 'held');
  assert.equal(g.update(-90, a, 32 + a.holdMs + 1, 0.016), 0);
  assert.equal(g.update(NaN, a, 1000, 0.016), 0);
  assert.ok(Number.isFinite(g.db));
});

test('MouthGate: a "loud" mark below "talking" does not skip talking', () => {
  const g = new MouthGate(), a = { ...A(), quietDb: -30, loudDb: -50 };
  assert.equal(g.update(-40, a, 0, 0.016), 0);
  assert.equal(g.update(-25, a, 16, 0.016), 2);
});

test('FaceMouthGate: follows mouth openness with hold', () => {
  const g = new FaceMouthGate(), a = A();
  let lvl = 0;
  for (let i = 0; i < 20; i++) lvl = g.update(0.3, a, i * 16, 0.016);
  assert.equal(lvl, 1);
  for (let i = 20; i < 40; i++) lvl = g.update(0.8, a, i * 16, 0.016);
  assert.equal(lvl, 2);
  for (let i = 40; i < 80; i++) lvl = g.update(0, a, i * 16, 0.016);
  assert.equal(lvl, 0);
  assert.equal(g.update(NaN, a, 2000, 0.016), 0);
  assert.ok(Number.isFinite(g.jaw));
});

test('parseSettingsFile: export format, plain settings, and refusals', () => {
  const s = DEFAULTS(); s.tracking.smoothing = 0.2;
  const skin = 'data:image/png;base64,iVBORw0KGgo=';
  const r = parseSettingsFile(JSON.stringify({ app: 'minecraft-vtuber', settings: s, skin }));
  assert.equal(r.settings.tracking.smoothing, 0.2);
  assert.equal(r.skin, skin);
  assert.equal(r.background, null);
  assert.equal(parseSettingsFile(JSON.stringify(s)).settings.tracking.smoothing, 0.2, 'bare settings object');
  assert.throws(() => parseSettingsFile('nope'), /pas du JSON valide/);
  assert.throws(() => parseSettingsFile('[1,2]'), /ne contient pas de réglages/);
  assert.throws(() => parseSettingsFile('{"hello": 1}'), /ne ressemble pas/);
  assert.throws(() => parseSettingsFile(null), /trop gros/);
});

test('parseSettingsFile: only image data URLs are accepted as skins/backgrounds', () => {
  const s = DEFAULTS();
  const r = parseSettingsFile(JSON.stringify({ settings: s, skin: 'javascript:alert(1)', background: 'data:text/html;base64,PGgxPg==' }));
  assert.equal(r.skin, null);
  assert.equal(r.background, null);
  const v = parseSettingsFile(JSON.stringify({ settings: s, background: 'data:video/mp4;base64,AAAA' }));
  assert.equal(v.background, 'data:video/mp4;base64,AAAA');
});
