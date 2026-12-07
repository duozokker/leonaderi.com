import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { convertImage, PRESETS, resolveCharset } from './convert.mjs';
import { cellGeometry, readFont, rowCount } from './font.mjs';

const font = readFont(fileURLToPath(new URL('./fonts/JetBrainsMono-Regular.ttf', import.meta.url)));

test('derives cell advance, line box and row count from font units', () => {
  const cell = cellGeometry(font, 20, 1.15);
  assert.equal(cell.advance, 12);
  assert.equal(cell.height, 23);
  assert.equal(cell.baseline, 18.7);
  assert.equal(rowCount(100, 400, 200, cell), 26);
  assert.equal(rowCount(1, 200, 1, cell), 1);
});

test('accepts precisely printable ASCII, with a background space always available', () => {
  assert.equal(resolveCharset('ascii').length, 95);
  assert.equal(resolveCharset('/||.'), ' /|.');
  assert.doesNotMatch(PRESETS.restrained, /[@#%&$a-z]/i);
  for (const invalid of [' ', '\x7f', 'é', '\n', '\t', '\x00']) {
    assert.throws(() => resolveCharset(invalid), /printable ASCII/);
  }
});

test('rerenders deterministically, leaves bare paper blank, and emits no trailing spaces', async () => {
  const size = 40;
  const pixels = Buffer.alloc(size * size, 248);
  for (let i = 7; i < 32; i++) {
    pixels[i * size + i] = 4;
    pixels[i * size + i + 1] = 4;
  }
  const input = await sharp(pixels, { raw: { width: size, height: size, channels: 1 } }).png().toBuffer();
  const options = { cols: 16, font, charset: '/|.', mode: 'line', white: 240 };
  const first = await convertImage(input, options);
  assert.deepEqual(first, await convertImage(input, options));
  assert.match(first.text, /[/|.]/);
  assert.doesNotMatch(first.text, /[^ /|.\n]/);
  assert.doesNotMatch(first.text, / +$/m);
  assert.equal(first.lines[0].trim(), '');
  assert.equal(first.text.split('\n').length, first.rows + 1);
  assert.equal((await convertImage(input, { ...options, white: 0, trim: true })).text, '\n');
});

test('engraving preserves the fixed grid and keeps narrow strokes off the surrounding paper', async () => {
  const width = 64;
  const height = 68;
  const plate = Buffer.alloc(width * height, 250);
  for (let y = 0; y < height; y++) {
    plate.fill(50, y * width + 27, y * width + 29);
  }
  plate[35 * width + 49] = 60;
  const image = await sharp(plate, { raw: { width, height, channels: 1 } }).png().toBuffer();
  const result = await convertImage(image, { cols: 8, rows: 4, font, mode: 'engraving', lineHeight: 1.25 });
  assert.deepEqual(result.offset, [0, 0]);
  assert.equal(result.lines.length, 4);
  for (const row of result.lines) assert.match(row, /^ {3}\S {4}$/);
  assert.deepEqual(result.lines.slice(1, 3), ['   |    ', '   |    ']);
});
