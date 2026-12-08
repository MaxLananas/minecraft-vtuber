import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS, sanitizeSettings, migrate, loadSettings, saveSettingsNow, SETTINGS_KEY, SETTINGS_VERSION } from '../src/settings.js';

const memoryStorage = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m };
};

test('garbage in, defaults out', () => {
  for (const junk of [null, undefined, 42, 'x', [], [1, 2], true, () => 1]) {
    assert.deepEqual(sanitizeSettings(junk), DEFAULTS(), `for ${String(junk)}`);
  }
});

test('valid settings survive a round trip unchanged', () => {
  const s = DEFAULTS();
  s.tracking.smoothing = 0.3;
  s.audio.source = 'mic';
  s.lighting.lights[0].color = '#123456';
  s.scene.camera = { pos: [1, 2, 3], target: [0, 1, 0] };
  assert.deepEqual(sanitizeSettings(JSON.parse(JSON.stringify(s))), s);
});

test('numbers: clamped, NaN/Infinity rejected, numeric strings accepted', () => {
  const s = sanitizeSettings({ tracking: { smoothing: 5, headSensitivity: NaN, maxSpeed: Infinity, returnAfter: '3' } });
  assert.equal(s.tracking.smoothing, 0.95);
  assert.equal(s.tracking.headSensitivity, DEFAULTS().tracking.headSensitivity);
  assert.equal(s.tracking.maxSpeed, DEFAULTS().tracking.maxSpeed);
  assert.equal(s.tracking.returnAfter, 3);
  assert.equal(sanitizeSettings({ model: { elbowRow: 4.6 } }).model.elbowRow, 5, 'integers are rounded');
  assert.equal(sanitizeSettings({ tracking: { smoothing: '' } }).tracking.smoothing, DEFAULTS().tracking.smoothing);
});

test('enums, colours, strings and booleans', () => {
  const s = sanitizeSettings({
    audio: { source: 'telepathy' }, perf: { cameraFps: '60', bodyEvery: 7 },
    lighting: { ambientColor: 'red', skyColor: '#ABCDEF' }, skin: { username: 'x'.repeat(100) },
    tracking: { mirror: 'yes', winks: true },
  });
  assert.equal(s.audio.source, 'either');
  assert.equal(s.perf.cameraFps, 60, '<select> values arrive as strings');
  assert.equal(s.perf.bodyEvery, 1);
  assert.equal(s.lighting.ambientColor, '#ffffff');
  assert.equal(s.lighting.skyColor, '#ABCDEF');
  assert.equal(s.skin.username.length, 16);
  assert.equal(s.tracking.mirror, true, 'non-boolean ignored');
  assert.equal(s.tracking.winks, true);
});

test('unknown keys are dropped (no prototype pollution, no junk kept)', () => {
  const s = sanitizeSettings(JSON.parse('{"__proto__": {"polluted": 1}, "tracking": {"__proto__": {"x": 1}, "evil": 1}, "extra": {"a": 1}}'));
  assert.equal(({}).polluted, undefined);
  assert.equal(s.extra, undefined);
  assert.equal(s.tracking.evil, undefined);
  assert.equal(Object.getPrototypeOf(s.tracking), Object.prototype);
});

test('lights: invalid entries cleaned, list capped', () => {
  const s = sanitizeSettings({ lighting: { lights: [null, 5, { type: 'laser', intensity: 99, color: 'blue', x: 'a' }, ...Array(30).fill({})] } });
  const l = s.lighting.lights;
  assert.ok(l.length <= 16);
  assert.equal(l[0].type, 'directional');
  assert.equal(l[0].intensity, 6);
  assert.equal(l[0].color, '#ffffff');
  assert.equal(typeof l[0].x, 'number');
  assert.deepEqual(sanitizeSettings({ lighting: { lights: 'nope' } }).lighting.lights, DEFAULTS().lighting.lights);
});

test('camera and face patches validated', () => {
  assert.equal(sanitizeSettings({ scene: { camera: { pos: [1, 2], target: [0, 0, 0] } } }).scene.camera, null);
  assert.equal(sanitizeSettings({ scene: { camera: { pos: [1, 2, 1e9], target: [0, 0, 0] } } }).scene.camera, null);
  const patch = Array(64).fill(null); patch[3] = '#FF0000'; patch[4] = 'javascript:alert(1)';
  const s = sanitizeSettings({ face: { patches: { neutral: patch, blink: [1, 2] } } });
  assert.equal(s.face.patches.neutral[3], '#ff0000');
  assert.equal(s.face.patches.neutral[4], null);
  assert.equal(s.face.patches.blink.length, 64);
  assert.equal(s.face.patches.mouthLoud.length, 64);
});

test('neutral pose: calibration values clamped to sane ranges', () => {
  const n = sanitizeSettings({ tracking: { neutral: { yaw: 99, earL: 0.01, blinkR: 0.9, torsoYaw: 'x' } } }).tracking.neutral;
  assert.equal(n.yaw, Math.PI);
  assert.equal(n.earL, 0.12);
  assert.equal(n.blinkR, 0.45);
  assert.equal(n.torsoYaw, 0);
  assert.equal(n.earR, 0.3, 'missing fields get defaults');
});

test('old v1 neutral without the new fields gets them filled in', () => {
  const s = sanitizeSettings({ tracking: { neutral: { yaw: 0.1, pitch: 0, roll: 0, x: 0, y: 0 } } });
  assert.equal(s.tracking.neutral.yaw, 0.1);
  assert.equal(s.tracking.neutral.earL, 0.3);
});

test('migrate: v1 blink threshold default moves to the fused scale', () => {
  assert.equal(sanitizeSettings({ tracking: { blinkThreshold: 0.45 } }).tracking.blinkThreshold, 0.5);
  assert.equal(sanitizeSettings({ tracking: { blinkThreshold: 0.6 } }).tracking.blinkThreshold, 0.6, 'custom values kept');
  assert.equal(sanitizeSettings({ version: 2, tracking: { blinkThreshold: 0.45 } }).tracking.blinkThreshold, 0.45, 'v2 untouched');
  assert.equal(migrate({}).version, SETTINGS_VERSION);
  const raw = { tracking: { blinkThreshold: 0.45 } };
  migrate(raw);
  assert.equal(raw.tracking.blinkThreshold, 0.45, 'input not mutated');
});

test('load/save with storage: corrupt JSON and full storage handled', () => {
  const st = memoryStorage();
  assert.deepEqual(loadSettings(st), DEFAULTS());
  st.setItem(SETTINGS_KEY, '{not json');
  const warn = console.warn; console.warn = () => {};
  try {
    assert.deepEqual(loadSettings(st), DEFAULTS());
    const s = DEFAULTS(); s.tracking.smoothing = 0.2;
    assert.equal(saveSettingsNow(s, st), true);
    assert.equal(loadSettings(st).tracking.smoothing, 0.2);
    const full = { setItem: () => { throw new Error('QuotaExceededError'); } };
    assert.equal(saveSettingsNow(s, full), false);
  } finally { console.warn = warn; }
});

test('DEFAULTS returns fresh objects each time', () => {
  const a = DEFAULTS(), b = DEFAULTS();
  a.tracking.neutral.yaw = 1;
  a.lighting.lights.push({});
  assert.equal(b.tracking.neutral.yaw, 0);
  assert.equal(b.lighting.lights.length, 3);
});

test('elbowRow label matches its range, light list capped at MAX_LIGHTS', async () => {
  const { readFile } = await import('node:fs/promises');
  const ui = await readFile(new URL('../src/ui.js', import.meta.url), 'utf8');
  const m = ui.match(/'elbowRow',\s*(\d+),\s*(\d+)[^)]*\)\.name\(T\('([^']+)'\)\)/);
  assert.ok(m, 'elbowRow control found');
  const min = Number(m[1]);
  const { FR } = await import('../src/i18n-fr.js');
  for (const label of [m[3], FR[m[3]] ?? '']) {
    const said = label.match(/\((\d+) =/);
    assert.ok(!said || Number(said[1]) >= min, `label "${label}" mentions a value below the minimum ${min}`);
  }
  const { MAX_LIGHTS, sanitizeSettings } = await import('../src/settings.js');
  const many = Array.from({ length: MAX_LIGHTS + 5 }, (_, i) => ({ name: `L${i}`, type: 'point' }));
  assert.equal(sanitizeSettings({ lighting: { lights: many } }).lighting.lights.length, MAX_LIGHTS);
  assert.match(ui, /lights\.length >= MAX_LIGHTS/, 'the Add light button respects the cap');
});

test('every null default has a cleaning function (nothing unchecked passes)', async () => {
  const { SCHEMA, sanitize } = await import('../src/settings.js');
  const missing = [];
  const walk = (d, s, p) => {
    for (const k of Object.keys(d)) {
      const v = d[k], sp = s?.[k];
      if (v === null && typeof sp !== 'function') missing.push(p + k);
      else if (v && typeof v === 'object' && !Array.isArray(v) && typeof sp !== 'function') walk(v, sp, `${p}${k}.`);
    }
  };
  walk(DEFAULTS(), SCHEMA, '');
  assert.deepEqual(missing, []);
  assert.equal(sanitize({ evil: true }, null, undefined), null, 'no schema: dropped');
});

test('debounced saves to two storages do not cancel each other', async () => {
  const { saveSettings } = await import('../src/settings.js');
  const mk = () => { const m = new Map(); return { m, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; };
  const a = mk(), b = mk();
  saveSettings({ n: 1 }, a);
  saveSettings({ n: 2 }, b);
  await new Promise((r) => { setTimeout(r, 400); });
  assert.equal(JSON.parse(a.m.get(SETTINGS_KEY)).n, 1);
  assert.equal(JSON.parse(b.m.get(SETTINGS_KEY)).n, 2);
});
