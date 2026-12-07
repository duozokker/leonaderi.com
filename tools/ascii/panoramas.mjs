import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { convertImage } from './convert.mjs';
import { readFont } from './font.mjs';
import { renderText } from './render.mjs';
import { contactSheet } from './sheet.mjs';

const plates = process.argv[2];
if (!plates) throw new Error('Usage: node tools/ascii/panoramas.mjs <plate-directory>');

const art = fileURLToPath(new URL('../../art/', import.meta.url));
const previews = join(art, '_preview');
const font = readFont(fileURLToPath(new URL('./fonts/JetBrainsMono-Regular.ttf', import.meta.url)));
const lineHeight = 1.25;

await mkdir(previews, { recursive: true });

function rectangle(left, top, right, bottom) {
  return { left, top, width: right - left, height: bottom - top };
}

// Bound the working image by its strong ink. Shaded highlights inside the
// crop and white gaps between things remain part of the sampled image.
async function plate(name, { crop, mask, padding = 2 } = {}) {
  let source = sharp(join(plates, name), { density: 288 }).flatten({ background: '#fff' }).greyscale();
  if (crop) source = source.extract(rectangle(...crop));
  const { data, info: { width, height } } = await source.raw().toBuffer({ resolveWithObject: true });
  let left = width;
  let top = height;
  let right = -1;
  let bottom = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const index = y * width + x;
      if (mask?.(x, y)) data[index] = 255;
      if (data[index] >= 215) continue;
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x);
      bottom = Math.max(bottom, y);
    }
  }
  if (right < 0) throw new Error(`Blank plate: ${name}`);
  const bounds = rectangle(
    Math.max(0, left - padding), Math.max(0, top - padding),
    Math.min(width, right + padding + 1), Math.min(height, bottom + padding + 1),
  );
  return sharp(data, { raw: { width, height, channels: 1 } }).extract(bounds).png().toBuffer();
}

const [
  dom, fernsehturm, rathaus, gate, oberbaum,
  lions, roses, weddingTower, university,
  cathedral, housesWest, housesEast, rhineBridge,
  sbahn, ice, regional, tram, rocket, artesiana,
] = await Promise.all([
  plate('berlin-landmarks.png', { crop: [40, 0, 750, 887] }),
  plate('berlin-landmarks.png', { crop: [820, 0, 946, 887] }),
  plate('berlin-landmarks.png', { crop: [985, 0, 1774, 887] }),
  plate('berlin-brandenburger-tor.png'),
  plate('berlin-oberbaumbruecke.png', {
    // Whiten the train below its roof and above the uninterrupted deck.
    mask: (x, y) => y >= 355 && y < 420 && x >= 211 && x <= 1965
      && (x < 746 || x > 895) && (x < 1275 || x > 1425),
  }),
  plate('darmstadt-loewentor-engraved.png'),
  plate('darmstadt-rosendom.png'),
  plate('darmstadt-hochzeitsturm.png'),
  plate('tu-darmstadt.png'),
  plate('mainz-dom-tonal.png'),
  plate('mainz-rhine.png', { crop: [32, 344, 616, 525], padding: 0 }),
  plate('mainz-rhine.png', { crop: [912, 350, 1394, 525], padding: 0 }),
  plate('mainz-theodor-heuss.png'),
  plate('train-sbahn.png', { crop: [36, 235, 2130, 538], padding: 0 }),
  plate('train-ice.png', { crop: [27, 278, 2143, 459], padding: 0 }),
  plate('train-regional.png', { crop: [31, 218, 2140, 491], padding: 0 }),
  plate('tram.png', { crop: [20, 237, 2152, 515], padding: 0 }),
  plate('rocket.png'),
  plate('artesiana-icon.svg', { padding: 0 }),
]);

const engraving = { white: 241, gamma: 0.86, contrast: 0.43 };
const distant = { white: 226, gamma: 1.15, contrast: 0.34 };
const fineIron = { white: 241, gamma: 0.83, contrast: 0.36 };
const vehicle = { white: 242, gamma: 0.8, contrast: 0.42 };
const charcoal = { white: 244, gamma: 0.74, contrast: 0.42 };

async function convert(source, cols, rows, tone = engraving) {
  const result = await convertImage(source, {
    font, cols, rows, lineHeight, mode: 'engraving', charset: 'engraving', grid: 15, ...tone,
  });
  return result.lines.map(line => line.trimEnd());
}

function trim(lines) {
  const first = lines.findIndex(line => line.trim());
  if (first === -1) throw new Error('Converted art is blank');
  const last = lines.findLastIndex(line => line.trim());
  const content = lines.slice(first, last + 1);
  const left = Math.min(...content.filter(line => line.trim()).map(line => line.search(/\S/)));
  return content.map(line => line.slice(left).trimEnd());
}

async function save(file, lines, narrow, cols = Math.max(...lines.map(line => line.length))) {
  if (lines.some(line => /[^ -~]| $/.test(line) || line.length > cols)) {
    throw new Error(`Invalid art geometry: ${file}`);
  }
  const text = lines.join('\n') + '\n';
  await writeFile(join(art, file + '.txt'), text);
  const image = renderText(text, font, {
    cols, lineHeight, size: narrow ? 6 : 8, ink: '#9a9a9a', paper: '#fcfcfc',
  });
  await writeFile(join(previews, file + '.png'), await image.encode('png'));
  return { file, cols, rows: lines.length };
}

async function scene(file, narrow, rows, ground, sky, paint) {
  const cols = narrow ? 108 : 320;
  const cells = Array.from({ length: rows }, () => Array(cols).fill(' '));
  const features = { lights: [], tracks: [], water: null };

  function stamp(lines, col, row) {
    for (const [dy, line] of lines.entries()) {
      if (!cells[row + dy]) continue;
      for (let dx = 0; dx < line.length; dx++) {
        const x = col + dx;
        if (x >= 0 && x < cols && line[dx] !== ' ') cells[row + dy][x] = line[dx];
      }
    }
  }

  async function place(source, x, width, height, bottom = ground, tone) {
    const lines = await convert(source, width, height, tone);
    const top = bottom - height + 1;
    stamp(lines, x, top);
    return { top, lines };
  }

  function terrain(from, to, strokes, y = ground) {
    for (let col = from; col <= to; col++) {
      if (cells[y][col] === ' ') cells[y][col] = strokes[(col - from) % strokes.length];
    }
  }

  function track(row, from, to, sprite, behind = []) {
    // The top edge is level even where the plate's cross-bracing meets it.
    for (let col = from; col <= to; col++) {
      if (!behind.some(([first, last]) => col >= first && col <= last)) {
        cells[row][col] = '--=-'[col % 4];
      }
    }
    features.tracks.push({ row, from, to, sprite: `sprite-${sprite}-${narrow ? 'narrow' : 'wide'}`, behind });
  }

  function light(col, row) {
    cells[row][col] = '*';
    features.lights.push({ row, col, glyph: '*' });
  }

  await paint({ place, terrain, track, light, stamp, features });
  const lines = cells.map(row => row.join('').trimEnd());
  return { ...await save(file, lines, narrow, cols), ground, sky, ...features };
}

const stoneLine = ".__ _..____  .___.  ___-- .___  _._ _._  ___.  ";

async function berlin(narrow) {
  const file = 'berlin-' + (narrow ? 'narrow' : 'wide');
  return scene(file, narrow, narrow ? 44 : 64, narrow ? 40 : 58, narrow ? [0, 20] : [0, 30],
    async ({ place, terrain, track, light, stamp }) => {
      const ground = narrow ? 40 : 58;
      if (!narrow) {
        await place(gate, 126, 62, 18);
        await place(rathaus, 256, 66, 20);
        stamp(['o'], 289, 46); // The clock face in the Rathaus tower.
      }
      const towerX = narrow ? 88 : 243;
      const tower = await place(fernsehturm, towerX, narrow ? 10 : 14, narrow ? 34 : 51, ground, charcoal);
      const tip = tower.lines.findIndex(line => line.trim());
      const tipColumn = towerX + tower.lines[tip].search(/\S/);
      stamp(Array(narrow ? 6 : 8).fill('|'), tipColumn, tower.top + tip + 1);
      light(tipColumn, tower.top + tip);
      await place(dom, narrow ? 56 : 188, narrow ? 37 : 56, narrow ? 18 : 27);
      await place(oberbaum, -1, narrow ? 56 : 132, narrow ? 8 : 18, ground, fineIron);
      const deck = ground - (narrow ? 3 : 6);
      track(deck, 0, narrow ? 54 : 130, 'sbahn', narrow ? [[17, 22], [31, 36]] : [[44, 53], [76, 86]]);
      terrain(narrow ? 55 : 131, narrow ? 107 : 319, stoneLine);
      terrain(narrow ? 62 : 126, narrow ? 103 : 312, ' .     .   .       ', ground + 1);
    });
}

async function darmstadt(narrow) {
  const file = 'darmstadt-' + (narrow ? 'narrow' : 'wide');
  return scene(file, narrow, narrow ? 43 : 64, narrow ? 39 : 59, narrow ? [0, 15] : [0, 21],
    async ({ place, terrain }) => {
      if (narrow) {
        await place(roses, 29, 22, 10, 39, distant);
        await place(weddingTower, 92, 12, 21);
        await place(university, 78, 30, 7, 39, distant);
        await place(lions, 0, 79, 24);
        terrain(0, 107, stoneLine);
      } else {
        await place(university, -4, 73, 17);
        await place(lions, 68, 132, 36);
        await place(roses, 212, 56, 23, 59, fineIron);
        await place(weddingTower, 276, 19, 34);
        terrain(0, 319, stoneLine);
        terrain(18, 301, '   .    .      .  ', 60);
      }
    });
}

async function mainz(narrow) {
  const file = 'mainz-' + (narrow ? 'narrow' : 'wide');
  return scene(file, narrow, narrow ? 49 : 72, narrow ? 39 : 59, narrow ? [0, 16] : [0, 22],
    async ({ place, terrain, track, features }) => {
      const ground = narrow ? 39 : 59;
      await place(cathedral, narrow ? 4 : 47, narrow ? 70 : 139, narrow ? 20 : 35, ground);
      await place(housesWest, narrow ? -7 : -1, narrow ? 27 : 66, narrow ? 5 : 11, ground, distant);
      await place(housesEast, narrow ? 61 : 174, narrow ? 15 : 61, narrow ? 5 : 11, ground, distant);
      const x = narrow ? 64 : 218;
      const bridge = await place(rhineBridge, x, narrow ? 44 : 102, narrow ? 5 : 8, ground, fineIron);
      track(bridge.top, x, narrow ? 107 : 319, 'regional');
      terrain(0, x - 1, '____..___._', ground);
      features.water = [ground + 1, narrow ? 48 : 71];
    });
}

const manifest = { scenes: {}, sprites: {}, rocket: {}, logo: {} };
for (const [name, compose] of Object.entries({ berlin, darmstadt, mainz })) {
  manifest.scenes[name] = { wide: await compose(false), narrow: await compose(true) };
}

const trains = {
  sbahn: [sbahn, 84, 6, 43, 4],
  ice: [ice, 104, 5, 53, 3],
  regional: [regional, 86, 6, 39, 4],
  tram: [tram, 78, 6, 41, 4],
};
for (const [name, [source, wideCols, wideRows, narrowCols, narrowRows]] of Object.entries(trains)) {
  for (const [variant, cols, rows] of [['wide', wideCols, wideRows], ['narrow', narrowCols, narrowRows]]) {
    const file = `sprite-${name}-${variant}`;
    const { cols: actualCols, rows: actualRows } = await save(file,
      trim(await convert(source, cols, rows, vehicle)), variant === 'narrow');
    manifest.sprites[file] = { cols: actualCols, rows: actualRows };
  }
}

for (const [variant, cols, rows] of [['wide', 16, 41], ['narrow', 8, 21]]) {
  manifest.rocket[variant] = await save(`rocket-${variant}`,
    trim(await convert(rocket, cols, rows, charcoal)), variant === 'narrow');
}

// Twin exhaust cores merge into a short feathered plume. Same attachment
// points and dimensions in all frames so the nozzles don't shift.
const plumes = [
  ["    ,=, ,=,", "    ;+; ;+;", "   .:x+=+x:.", "    ;+xxx+;", "     :=x=:", "     .;+;.", "      :=:", "       ;", "       ."],
  ["    ,=, ,=,", "    :+; :+;", "   .;x+=+x;.", "    :=xxx=:", "     ;+x+;", "     .:=:", "      .;.", "      :,", "      ."],
  ["    ,=, ,=,", "    ;+; ;+;", "   .:x+=+x:.", "    :+xxx+:", "     ;=x=;", "     .:+:.", "      ,;:", "       .;", "        ."],
];
manifest.rocket.flames = [];
for (const [index, plume] of plumes.entries()) {
  manifest.rocket.flames.push(await save(`rocket-flame-${index + 1}`, trim(plume), false));
}

const mark = trim(await convert(artesiana, 40, undefined, { ...charcoal, white: 250, gamma: 0.69 }));
const label = 'artesiana'.padStart(Math.floor((40 + 'artesiana'.length) / 2));
manifest.logo = await save('logo-artesiana', [...mark, '', label], false);
await writeFile(join(art, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');

async function sheet(name, files, columns, width) {
  const canvas = await contactSheet(
    files.map(file => ({ image: join(previews, file + '.png'), caption: file })),
    { cols: columns, width },
  );
  await writeFile(join(previews, `sheet-${name}.png`), await canvas.encode('png'));
}

const cityFiles = Object.keys(manifest.scenes);
await Promise.all([
  sheet('wide', cityFiles.map(city => city + '-wide'), 1, 1560),
  sheet('narrow', cityFiles.map(city => city + '-narrow'), 3, 413),
  sheet('sprites', [
    ...Object.keys(manifest.sprites), 'rocket-wide', 'rocket-narrow',
    'rocket-flame-1', 'rocket-flame-2', 'rocket-flame-3', 'logo-artesiana',
  ], 2, 530),
]);
