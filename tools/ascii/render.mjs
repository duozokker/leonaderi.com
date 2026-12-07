import { readFile, writeFile } from 'node:fs/promises';
import { createCanvas } from '@napi-rs/canvas';
import { number, parseArgs, runCLI } from './cli.mjs';
import { cellGeometry, paintGlyph, readFont } from './font.mjs';

export function renderText(text, font, { lineHeight = 1.2, size = 14, ink = '#111', paper = '#fff', cols } = {}) {
  const lines = text.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n');
  if (lines.some(line => /[^ -~]/u.test(line))) throw new Error('Text must contain only printable ASCII and newlines');
  const cell = cellGeometry(font, size, lineHeight);
  const contentCols = lines.reduce((max, line) => Math.max(max, line.length), 0);
  const canvas = createCanvas(Math.max(1, Math.ceil(Math.max(cols ?? 0, contentCols) * cell.advance)),
    Math.ceil(lines.length * cell.height));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = paper;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = ink;
  lines.forEach((line, row) => {
    for (let col = 0; col < line.length; col++) {
      if (line[col] !== ' ') {
        paintGlyph(ctx, font, line[col], col * cell.advance, row * cell.height + cell.baseline, cell.scale);
      }
    }
  });
  return canvas;
}

const usage = 'node render.mjs <file.txt> --font <path> [--line-height 1.2] [--size 14] [--out file.png] [--ink "#111"] [--paper "#fff"]';

function color(value) {
  if (!/^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(value)) throw new Error('Expected a hex color such as #fff');
  return value;
}

runCLI(import.meta.url, usage, async args => {
  const { inputs: [input], values } = parseArgs(args, {
    font: String, 'line-height': number('line-height', 0.5, 3),
    size: number('size', 1, 200), out: String, ink: color, paper: color,
  });
  if (!values.font) throw new Error('--font is required');
  const canvas = renderText(await readFile(input, 'utf8'), readFont(values.font), {
    lineHeight: values['line-height'], size: values.size, ink: values.ink, paper: values.paper,
  });
  const out = values.out ?? (input.endsWith('.txt') ? input.replace(/\.txt$/, '.png') : `${input}.png`);
  await writeFile(out, await canvas.encode('png'));
});
