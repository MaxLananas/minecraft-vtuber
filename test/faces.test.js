// Expression faces: starter faces guessed from a skin, and composing a state's pixels.
import { test } from 'node:test';
import assert from 'node:assert/strict';

// Node has no ImageData; a minimal stand-in with the same shape.
globalThis.ImageData ??= class ImageData {
  constructor(a, w, h) {
    if (typeof a === 'number') { this.width = a; this.height = w; this.data = new Uint8ClampedArray(a * w * 4); }
    else { this.data = a; this.width = w; this.height = h; }
  }
};
const { autoPatches, composeState, facePalette, visibleFace, isEmpty, emptyPatch, rgbToHex, FACE_STATES } = await import('../src/faces.js');

/** A 64×64 skin (scale s) whose face is skin-tone with white+blue eyes on row 4 and a mouth on row 6. */
function skin(s = 1, { hat = false } = {}) {
  const W = 64 * s, data = new Uint8ClampedArray(W * W * 4);
  const put = (x, y, rgba) => { for (let yy = y * s; yy < (y + 1) * s; yy++) for (let xx = x * s; xx < (x + 1) * s; xx++) data.set(rgba, (yy * W + xx) * 4); };
  for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) put(8 + c, 8 + r, r < 2 ? [60, 40, 30, 255] : [227, 176, 138, 255]);
  put(9, 12, [255, 255, 255, 255]); put(10, 12, [59, 111, 209, 255]);
  put(13, 12, [59, 111, 209, 255]); put(14, 12, [255, 255, 255, 255]);
  put(11, 14, [120, 60, 50, 255]); put(12, 14, [120, 60, 50, 255]);
  if (hat) put(40 + 3, 8 + 6, [0, 200, 0, 255]);   // outer layer covers face pixel (3, 6)
  return { data: new ImageData(data, W, W), scale: s };
}
const settings = (patches, showOuter = true) => ({ model: { showOuter }, face: { patches } });

test('FACE_STATES ids match the settings patch keys', () => {
  assert.deepEqual(FACE_STATES.map((f) => f.id), ['neutral', 'blink', 'mouthQuiet', 'mouthLoud']);
});

test('autoPatches finds the eyes and the mouth', () => {
  const p = autoPatches(skin(), true);
  assert.ok(isEmpty(p.neutral));
  const blinkCells = p.blink.map((v, i) => (v ? i : -1)).filter((i) => i >= 0);
  assert.deepEqual(blinkCells, [4 * 8 + 1, 4 * 8 + 2, 4 * 8 + 5, 4 * 8 + 6], 'eyelids over both eyes on row 4');
  assert.ok(p.mouthQuiet[6 * 8 + 3] && p.mouthQuiet[6 * 8 + 4], 'mouth on row 6');
  assert.ok(p.mouthLoud[7 * 8 + 3], 'loud mouth opens a row lower');
});

test('autoPatches on a blank face still gives usable defaults', () => {
  const W = 64, data = new Uint8ClampedArray(W * W * 4).fill(200);
  const p = autoPatches({ data: new ImageData(data, W, W), scale: 1 }, false);
  assert.ok(!isEmpty(p.blink) && !isEmpty(p.mouthQuiet));
});

test('HD skins: same guesses at scale 4', () => {
  const a = autoPatches(skin(1), true), b = autoPatches(skin(4), true);
  assert.deepEqual(a, b);
});

test('composeState: neutral always, blink per half, loud falls back to talking', () => {
  const sk = skin();
  const P = { neutral: emptyPatch(), blink: emptyPatch(), mouthQuiet: emptyPatch(), mouthLoud: emptyPatch() };
  P.neutral[0] = '#010203';
  P.blink[4 * 8 + 1] = '#aa0000'; P.blink[4 * 8 + 6] = '#00aa00';
  P.mouthQuiet[6 * 8 + 4] = '#0000aa';
  const px = (img, c, r) => { const k = ((8 + r) * img.width + 8 + c) * 4; return rgbToHex(img.data[k], img.data[k + 1], img.data[k + 2]); };
  const winkR = composeState(sk, settings(P), { eyeR: true, eyeL: false, mouth: 0 });
  assert.equal(px(winkR, 0, 0), '#010203');
  assert.equal(px(winkR, 1, 4), '#aa0000', 'left half of the grid = character right eye');
  assert.notEqual(px(winkR, 6, 4), '#00aa00', 'other eye untouched');
  const loud = composeState(sk, settings(P), { eyeR: false, eyeL: false, mouth: 2 });
  assert.equal(px(loud, 4, 6), '#0000aa', 'empty Loud face reuses Talking');
  assert.notEqual(sk.data.data, loud.data, 'the skin itself is not modified');
});

test('patches paint the outer layer where it covers the face', () => {
  const sk = skin(1, { hat: true });
  const P = { neutral: emptyPatch() };
  P.neutral[6 * 8 + 3] = '#123456';
  const img = composeState(sk, settings(P, true), { eyeR: false, eyeL: false, mouth: 0 });
  const k = ((8 + 6) * img.width + 40 + 3) * 4;
  assert.equal(rgbToHex(img.data[k], img.data[k + 1], img.data[k + 2]), '#123456');
  assert.equal(rgbToHex(...visibleFace(img, 1, true).data.slice((6 * 8 + 3) * 4, (6 * 8 + 3) * 4 + 3)), '#123456');
});

test('facePalette: most common colour first', () => {
  const pal = facePalette(skin(), true);
  assert.equal(pal[0], '#e3b08a');
  assert.ok(pal.includes('#ffffff') && pal.includes('#3b6fd1'));
});
