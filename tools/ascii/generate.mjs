import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { parseArgs, runCLI } from './cli.mjs';
import { convertImage } from './convert.mjs';
import { readFont } from './font.mjs';
import { renderText } from './render.mjs';
import { contactSheet } from './sheet.mjs';

const directory = fileURLToPath(new URL('.', import.meta.url));
const fonts = [
  ['Geist Mono', 'GeistMono-Regular.ttf'],
  ['IBM Plex Mono', 'IBMPlexMono-Regular.ttf'],
  ['JetBrains Mono', 'JetBrainsMono-Regular.ttf'],
  ['Commit Mono', 'CommitMono-400-Regular.otf'],
  ['Departure Mono', 'DepartureMono-Regular.otf'],
];
const lineHeights = [1, 1.15, 1.3];
const comparisons = ['mainz-dom', 'darmstadt-loewentor', 'train-ice'];
const joiningTest = [
  '|     / \\   ____     +--+         /\\',
  '|    /   \\  ,,,,     |  |        /  \\',
  '|   /     \\          |  |       /    \\',
  '|  /       \\         +--+      /______\\',
  '| /         \\',
].join('\n');

const recipes = {
  'darmstadt-rosendom': { mode: 'line', charset: 'line' },
  'train-ice': { mode: 'line', gamma: 1.15 },
  'train-regional': { mode: 'line', gamma: 1.05 },
  'train-sbahn': { mode: 'mixed', gamma: 1.14 },
  tram: { mode: 'mixed', gamma: 1.10 },
  'tu-berlin': { mode: 'line', gamma: 1.12 },
  'mainz-rhine': { mode: 'mixed', gamma: 1.05 },
  'darmstadt-hochzeitsturm': { mode: 'mixed', gamma: 1.05 },
};

export async function plateCrop(input) {
  // Find the dark subject at thumbnail scale, then leave a modest paper margin.
  const source = sharp(input);
  const { width, height } = (await source.metadata()).autoOrient;
  const { data, info } = await source.autoOrient().flatten({ background: '#fff' })
    .resize({ width: 480 }).greyscale().raw().toBuffer({ resolveWithObject: true });
  const colHits = new Uint32Array(info.width);
  const rowHits = new Uint32Array(info.height);
  for (let i = 0; i < data.length; i++) {
    if (data[i] < 195) {
      colHits[i % info.width]++;
      rowHits[Math.floor(i / info.width)]++;
    }
  }
  const meaningful = hits => hits >= 2;
  const firstCol = colHits.findIndex(meaningful);
  const firstRow = rowHits.findIndex(meaningful);
  if (firstCol < 0 || firstRow < 0) return undefined;
  const pad = 7;
  const inkLeft = Math.floor((firstCol - pad) * width / info.width);
  const top = Math.max(0, Math.floor((firstRow - pad) * height / info.height));
  const inkRight = Math.ceil((colHits.findLastIndex(meaningful) + pad + 1) * width / info.width);
  const bottom = Math.min(height, Math.ceil((rowHits.findLastIndex(meaningful) + pad + 1) * height / info.height));
  // Keep the search rectangle wide enough that a tall plate fits on a contact sheet.
  const padSides = Math.max(0, Math.round(((bottom - top) * 0.72 - (inkRight - inkLeft)) / 2));
  const left = Math.max(0, inkLeft - padSides);
  const right = Math.min(width, inkRight + padSides);
  return { left, top, width: right - left, height: bottom - top };
}

export async function makePreview(plate, font, lineHeight, cols, grid = 6) {
  const size = font.familyName === 'Departure Mono' ? 11 : 14;
  const result = await convertImage(plate.input, {
    font, cols, lineHeight, crop: plate.crop, trim: true, grid, ...recipes[plate.name],
  });
  return { ...result, image: renderText(result.text, font, { lineHeight, size }) };
}

async function savePng(path, image) {
  await writeFile(path, await image.encode('png'));
}

async function fontSheet(plates, out) {
  const items = [];
  for (const [label, file] of fonts) {
    const font = readFont(join(directory, 'fonts', file));
    for (const lineHeight of lineHeights) {
      const tiles = await Promise.all(comparisons.map(async name => {
        const { image } = await makePreview(plates.get(name), font, lineHeight, 100);
        return { image, caption: `${label} / ${lineHeight.toFixed(2)} / ${name}` };
      }));
      const size = label === 'Departure Mono' ? 11 : 14;
      items.push(...tiles, {
        image: renderText(joiningTest, font, { lineHeight, size }),
        caption: `${label} / ${lineHeight.toFixed(2)} / joins`,
      });
    }
    console.log(`Rendered ${label} across three line heights`);
  }
  await savePng(join(out, 'font-sheet.png'), await contactSheet(items, { cols: 4, width: 880, widths: [880, 880, 880, 360] }));
}

async function sceneSheets(plates, out) {
  const font = readFont(join(directory, 'fonts', 'JetBrainsMono-Regular.ttf'));
  const lineHeight = 1;
  for (const cols of [120, 80, 56]) {
    const items = [];
    for (const plate of plates.values()) {
      const id = `${plate.name}-${cols}`;
      const { image, text } = await makePreview(plate, font, lineHeight, cols);
      await writeFile(join(out, `${id}.txt`), text);
      await savePng(join(out, `${id}.png`), image);
      items.push({ image, caption: id });
    }
    items.sort((a, b) => a.image.height - b.image.height);
    await savePng(join(out, `contact-${cols}.png`), await contactSheet(items, {
      width: Math.ceil(cols * 14 * 0.6) + 24,
    }));
    console.log(`Rendered ${plates.size} scenes at ${cols} columns`);
  }
}

runCLI(import.meta.url, 'node generate.mjs <plates-dir> [--out dir] [--only fonts|scenes]', async args => {
  const { inputs: [input], values } = parseArgs(args, { out: String, only: String });
  if (values.only && !['fonts', 'scenes'].includes(values.only)) throw new Error('--only must be fonts or scenes');
  const out = values.out ?? join(directory, 'out');
  const names = (await readdir(input)).filter(name => name.endsWith('.png') && name !== 'contact-sheet.png').sort();
  const records = await Promise.all(names.map(async file => {
    const path = join(input, file);
    const name = file.slice(0, -4);
    return [name, { input: path, name, crop: await plateCrop(path) }];
  }));
  const plates = new Map(records);
  if (!plates.size) throw new Error('No PNG plates found');
  if (values.only !== 'scenes' && !comparisons.every(name => plates.has(name))) {
    throw new Error(`Font comparison needs these plates: ${comparisons.join(', ')}`);
  }
  await mkdir(out, { recursive: true });
  if (values.only !== 'scenes') await fontSheet(plates, out);
  if (values.only !== 'fonts') await sceneSheets(plates, out);
});
