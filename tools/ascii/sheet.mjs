import { basename } from 'node:path';
import { writeFile } from 'node:fs/promises';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { number, parseArgs, runCLI } from './cli.mjs';

export async function contactSheet(items, { cols = 3, width = 560, widths = Array(cols).fill(width) } = {}) {
  const padding = 12;
  const captionHeight = 26;
  const tiles = await Promise.all(items.map(async ({ image, caption }, index) => {
    const source = typeof image === 'string' || Buffer.isBuffer(image) ? await loadImage(image) : image;
    const scale = Math.min(1, (widths[index % cols] - 2 * padding) / source.width);
    return { source, caption, width: source.width * scale, height: source.height * scale };
  }));
  const rows = [];
  for (let i = 0; i < tiles.length; i += cols) {
    const row = tiles.slice(i, i + cols);
    rows.push({ tiles: row, height: Math.ceil(Math.max(...row.map(tile => tile.height)) + captionHeight + 2 * padding) });
  }
  const canvas = createCanvas(widths.reduce((sum, tileWidth) => sum + tileWidth, 0), rows.reduce((sum, row) => sum + row.height, 0));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#e9e9e9';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.font = '14px sans-serif';
  let y = 0;
  for (const row of rows) {
    row.tiles.forEach((tile, col) => {
      const x = widths.slice(0, col).reduce((sum, tileWidth) => sum + tileWidth, 0);
      const tileWidth = widths[col];
      ctx.fillStyle = '#fff';
      ctx.fillRect(x + 2, y + 2, tileWidth - 4, row.height - 4);
      ctx.fillStyle = '#222';
      ctx.fillText(tile.caption, x + padding, y + padding + 13, tileWidth - 2 * padding);
      ctx.drawImage(tile.source, x + padding, y + padding + captionHeight, tile.width, tile.height);
    });
    y += row.height;
  }
  return canvas;
}

const usage = 'node sheet.mjs <preview.png>... [--cols 3] [--width 560] [--out contact-sheet.png]';

runCLI(import.meta.url, usage, async args => {
  const { inputs, values } = parseArgs(args, {
    cols: number('cols', 1, 20, true), width: number('width', 80, 2000, true), out: String,
  }, { multiple: true });
  const canvas = await contactSheet(inputs.map(image => ({ image, caption: basename(image, '.png') })), values);
  await writeFile(values.out ?? 'contact-sheet.png', await canvas.encode('png'));
});
