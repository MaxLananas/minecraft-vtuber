// The page's Content-Security-Policy allows exactly the inline import map by hash.
// Editing the import map without updating the hash would block every module: this catches it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const csp = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/)?.[1] ?? '';

test('CSP present and strict where it matters', () => {
  assert.ok(csp, 'CSP meta tag found');
  const dirs = Object.fromEntries(csp.split(';').map((d) => d.trim().split(/\s+/)).map(([k, ...v]) => [k, v]));
  assert.ok(!dirs['script-src'].includes("'unsafe-inline'"), 'no inline scripts');
  assert.ok(!dirs['script-src'].includes("'unsafe-eval'"), 'no eval');
  assert.deepEqual(dirs['object-src'], ["'none'"]);
  assert.deepEqual(dirs['base-uri'], ["'none'"]);
});

test('every inline script is allowed by its hash', () => {
  const inline = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  assert.ok(inline.length >= 1, 'the import map');
  for (const body of inline) {
    const h = `'sha256-${createHash('sha256').update(body).digest('base64')}'`;
    assert.ok(csp.includes(h), `inline script needs ${h} in script-src`);
  }
});
