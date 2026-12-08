// Interface language: every text the code shows has a French translation with the same
// {placeholders}, no translation is left over, and the helpers behave.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { FR } from '../src/i18n-fr.js';
import { T, opts, setLanguage, getLanguage, frenchSpacing, LANGUAGES } from '../src/i18n.js';
import { FACE_STATES } from '../src/faces.js';
import { DEFAULT_LIGHTS } from '../src/settings.js';

const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const SRC = fs.readdirSync(new URL('../src/', import.meta.url)).filter((f) => f.endsWith('.js') && !f.startsWith('i18n'));
const LIT = String.raw`'((?:[^'\\]|\\.)*)'`;
const unescape = (s) => s.replace(/\\(['"\\])/g, '$1');

/** Every English source text the app can show, found in the code. */
function usedKeys() {
  const keys = new Set();
  for (const f of SRC) {
    const src = read(`src/${f}`);
    for (const m of src.matchAll(new RegExp(String.raw`\bTe?\(` + LIT, 'g'))) keys.add(unescape(m[1]));
    for (const m of src.matchAll(/\bopts\(\{([\s\S]*?)\}\)/g)) {
      for (const k of m[1].matchAll(new RegExp(LIT + String.raw`\s*:`, 'g'))) keys.add(unescape(k[1]));
    }
  }
  const html = read('index.html');
  for (const m of html.matchAll(/data-i18n="([^"]+)"/g)) keys.add(m[1]);
  for (const m of html.matchAll(/(?:aria-label|title|placeholder)="([^"]+)"/g)) keys.add(m[1]);
  for (const s of FACE_STATES) { keys.add(s.label); keys.add(s.help); }
  for (const l of DEFAULT_LIGHTS()) keys.add(l.name);
  keys.add(read('src/main.js').match(/const SHORTCUTS = '([^']+)'/)[1]);
  return keys;
}
const placeholders = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

test('every text shown by the app has a French translation', () => {
  const missing = [...usedKeys()].filter((k) => !(k in FR));
  assert.deepEqual(missing, []);
});

test('no French translation is left unused (stale keys)', () => {
  const used = usedKeys();
  const stale = Object.keys(FR).filter((k) => !used.has(k));
  assert.deepEqual(stale, []);
});

test('placeholders are the same in English and French', () => {
  for (const [en, fr] of Object.entries(FR)) assert.deepEqual(placeholders(fr), placeholders(en), en);
});

test('translations are clean: not empty, no double quotes (they go into HTML attributes), no stray spaces', () => {
  for (const [en, fr] of Object.entries(FR)) {
    assert.ok(fr.trim(), `empty: ${en}`);
    assert.ok(!fr.includes('"'), `use « » instead of " in: ${fr}`);
    assert.ok(!/ {3,}/.test(fr) || / {2}/.test(en), `stray spaces in: ${fr}`);
    assert.equal(/^\s/.test(fr), /^\s/.test(en), `leading space must match: ${en}`);
  }
});

test('texts are passed to T() as literals (otherwise the checks above cannot see them)', () => {
  const offenders = [];
  for (const f of SRC) {
    read(`src/${f}`).split('\n').forEach((line, i) => {
      for (const m of line.matchAll(/\bTe?\((?!')/g)) {
        if (!line.includes('i18n-dynamic') && !/function T|const Te? =|\bT\(text|esc\(T\(text\)\)/.test(line)) offenders.push(`${f}:${i + 1}: ${line.trim()}`);
        void m;
      }
    });
  }
  assert.deepEqual(offenders, []);
});

test('T: lookup, fallback, placeholders, French spacing', () => {
  const before = getLanguage();
  assert.ok(LANGUAGES.includes(before));
  setLanguage('fr', false);
  assert.equal(T('▶ Start webcam'), '▶ Démarrer la webcam');
  assert.equal(T('not in the dictionary'), 'not in the dictionary', 'falls back to the English text');
  assert.equal(T('arms: {sides}', { sides: 'G D' }), 'bras\u00a0: G D', 'non-breaking space before the colon');
  assert.equal(T('{n} connected ✔', { n: 2 }), '2 connectée(s) ✔');
  assert.equal(T('Tracking · {fps} fps'), 'Suivi · {fps} im/s', 'missing params stay visible');
  assert.deepEqual(opts({ 'Small': 'small', 'Large': 'large' }), { 'Petit': 'small', 'Grand': 'large' });
  setLanguage('en', false);
  assert.equal(T('▶ Start webcam'), '▶ Start webcam');
  assert.equal(T('arms: {sides}', { sides: 'L' }), 'arms: L');
  assert.equal(setLanguage('xx', false), false, 'unknown language refused');
  assert.equal(getLanguage(), 'en');
  setLanguage(before, false);
});

test('frenchSpacing leaves URLs and times alone', () => {
  assert.equal(frenchSpacing('ouvrez http://localhost:8417'), 'ouvrez http://localhost:8417');
  assert.equal(frenchSpacing('Erreur : x ? « y »'), 'Erreur\u00a0: x\u00a0? «\u00a0y\u00a0»');
});

test('every option label in a menu stays unique after translation', () => {
  for (const f of SRC) {
    for (const m of read(`src/${f}`).matchAll(/\bopts\(\{([\s\S]*?)\}\)/g)) {
      const labels = [...m[1].matchAll(new RegExp(LIT + String.raw`\s*:`, 'g'))].map((k) => FR[unescape(k[1])]);
      assert.equal(new Set(labels).size, labels.length, `duplicate French labels in ${f}: ${labels}`);
    }
  }
});
