import { writeFile } from 'node:fs/promises';
import sharp from 'sharp';
import { number, parseArgs, runCLI } from './cli.mjs';
import { ASCII, readFont, rowCount } from './font.mjs';
import { engraveGrid, glyphTemplates, matchGrid } from './match.mjs';

export const PRESETS = Object.freeze({
  ascii: ASCII,
  restrained: " .,:;'\"-_=+|/\\()[]<>^~!*",
  line: " .,:;'\`-_=+|/\\()[]<>^",
  tone: ' .,:;-~=+*oO#%@',
  engraving: " .'-,_:\"^;+=|/\\~*x#%",
});

export function resolveCharset(value) {
  const charset = Object.hasOwn(PRESETS, value) ? PRESETS[value] : value;
  if (!charset || /[^ -~]/u.test(charset) || !charset.trim()) {
    throw new Error('--charset must contain printable ASCII and at least one visible character');
  }
  return ' ' + [...new Set(charset)].filter(char => char !== ' ').join('');
}

function trimLines(lines) {
  const content = lines.filter(Boolean);
  if (!content.length) return [''];
  const first = lines.findIndex(Boolean);
  const last = lines.findLastIndex(Boolean);
  const margin = content.reduce((min, line) => Math.min(min, line.search(/\S/)), Infinity);
  return lines.slice(first, last + 1).map(line => line.slice(margin));
}

export async function convertImage(input, {
  cols, font, lineHeight = 1.2, mode = 'mixed',
  charset = mode === 'engraving' ? 'engraving' : 'restrained', gamma = 0.85,
  white = 240, crop, trim = false, grid = 6, rows: requestedRows, contrast = 0.42,
}) {
  if (!['line', 'tone', 'mixed', 'engraving'].includes(mode)) throw new Error('Unknown conversion mode');
  if (grid !== 6 && grid !== 15) throw new Error('Grid must have 6 or 15 zones');
  const templates = glyphTemplates(font, lineHeight, resolveCharset(charset), grid);
  // Crop coordinates address the image after applying its EXIF orientation.
  const source = sharp(input);
  const { autoOrient: oriented } = await source.metadata();
  if (crop && (crop.left + crop.width > oriented.width || crop.top + crop.height > oriented.height)) {
    throw new Error('--crop must be inside the oriented image');
  }
  const imageWidth = crop?.width ?? oriented.width;
  const imageHeight = crop?.height ?? oriented.height;
  const rows = requestedRows ?? rowCount(cols, imageWidth, imageHeight, templates.cell);
  const width = cols * templates.width;
  const height = requestedRows || mode === 'engraving' ? rows * templates.height
    : Math.max(1, Math.round(width * imageHeight / imageWidth *
      (templates.height / templates.width) * (templates.cell.advance / templates.cell.height)));
  if (width * height > 12_000_000) throw new Error('Image is too large at the requested columns');
  let pipeline = source.autoOrient().flatten({ background: '#fff' });
  if (crop) pipeline = pipeline.extract(crop);
  const grayscale = await pipeline.resize(width, height, { fit: 'fill' }).greyscale().raw().toBuffer();
  const ink = Float32Array.from(grayscale, value => value < white ? (1 - value / white) ** gamma : 0);
  const result = mode === 'engraving'
    ? engraveGrid(ink, cols, rows, templates, contrast)
    : matchGrid(ink, width, height, cols, rows, templates, mode);
  const lines = result.lines.map(line => line.trimEnd());
  const output = trim ? trimLines(lines) : lines;
  return { ...result, cols, rows, text: output.join('\n') + '\n' };
}

const usage = 'node convert.mjs <image> --cols <n> --font <path> [--rows <n>] [--line-height 1.2] [--mode line|tone|mixed|engraving] [--contrast 0.42] [--charset <string or preset>] [--gamma 0.85] [--white 240] [--crop x,y,w,h] [--trim] [--grid 6|15] [--out file.txt]';

function parseCrop(value) {
  if (!/^\d+,\d+,\d+,\d+$/.test(value)) throw new Error('--crop must have the form x,y,w,h');
  const [left, top, width, height] = value.split(',').map(Number);
  if (![left, top, width, height].every(Number.isSafeInteger) || width === 0 || height === 0) {
    throw new Error('--crop must have positive integer dimensions');
  }
  return { left, top, width, height };
}

runCLI(import.meta.url, usage, async args => {
  const { inputs: [input], values } = parseArgs(args, {
    font: String, cols: number('cols', 1, 1000, true), 'line-height': number('line-height', 0.5, 3),
    mode: String, charset: String, gamma: number('gamma', 0.1, 5),
    rows: number('rows', 1, 1000, true), contrast: number('contrast', 0, 2),
    white: number('white', 0, 255, true), grid: number('grid', 6, 15, true), crop: parseCrop, trim: Boolean, out: String,
  });
  if (!values.cols || !values.font) throw new Error('--cols and --font are required');
  const result = await convertImage(input, {
    ...values, font: readFont(values.font), lineHeight: values['line-height'],
  });
  if (values.out) await writeFile(values.out, result.text);
  else process.stdout.write(result.text);
});
