import { createCanvas } from '@napi-rs/canvas';
import { cellGeometry, paintGlyph } from './font.mjs';

const offsets = [[0, 0], [-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]];
const contours = new Set(".,:;'\"-_=+|/\\()[]{}<>^~`!");
const toneGlyphs = new Set(" .,:;~-_=+*#%@oO");
const shortlistSize = 6;
const strokeGlyphs = new Set("|/\\_-=:'\".,");
const directionalGlyphs = new Set("|/\\_^");
const neighbors = offsets.slice(1);

function makeZones(width, height, grid) {
  const columns = grid === 6 ? 2 : 3;
  const rows = grid === 6 ? 3 : 5;
  return Array.from({ length: grid }, (_, index) => {
    const col = index % columns;
    const row = Math.floor(index / columns);
    const x = (col + 0.5) * width / columns;
    const stagger = grid === 6 ? (0.5 - col) * 0.4 : 0;
    const y = (row + 0.5 + stagger) * height / rows;
    const radius = Math.max(width / columns, height / rows) * 0.64;
    const weights = new Float32Array(width * height);
    let sum = 0;
    for (let i = 0; i < weights.length; i++) {
      const distance = Math.hypot(i % width + 0.5 - x, Math.floor(i / width) + 0.5 - y);
      weights[i] = Math.max(0, 1 - distance / radius);
      sum += weights[i];
    }
    return { x, y, weights: weights.map(weight => weight / sum) };
  });
}

function describe(pixels, zones, output) {
  for (let z = 0; z < zones.length; z++) {
    let sum = 0;
    const { weights } = zones[z];
    for (let i = 0; i < pixels.length; i++) sum += pixels[i] * weights[i];
    output[z] = sum;
  }
  return output;
}

function blur(pixels, width, height, result, scratch) {
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      scratch[i] = (2 * pixels[i] + (x ? pixels[i - 1] : 0) +
        (x + 1 < width ? pixels[i + 1] : 0)) / 4;
    }
  }
  for (let i = 0; i < pixels.length; i++) {
    result[i] = (2 * scratch[i] + (scratch[i - width] ?? 0) + (scratch[i + width] ?? 0)) / 4;
  }
}

function templateVariant(pixels, width, height, dx, dy) {
  const positions = [];
  const weights = [];
  let energy = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const sx = x - dx;
      const sy = y - dy;
      if (sx < 0 || sx >= width || sy < 0 || sy >= height) continue;
      const value = pixels[sy * width + sx];
      if (value <= 0.0001) continue;
      positions.push(y * width + x);
      weights.push(value);
      energy += value * value;
    }
  }
  return {
    positions: Uint16Array.from(positions), weights: Float32Array.from(weights), energy,
    shift: Math.abs(dx) + Math.abs(dy),
  };
}

export function glyphTemplates(font, lineHeight, charset, grid) {
  const width = 8;
  const cell = cellGeometry(font, 1, lineHeight);
  const height = Math.max(5, Math.round(width * cell.height / cell.advance));
  const zones = makeZones(width, height, grid);
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  const glyphs = Array.from(charset, char => {
    ctx.clearRect(0, 0, width, height);
    paintGlyph(ctx, font, char, 0, cell.baseline * height / cell.height,
      cell.scale * width / cell.advance, cell.scale * height / cell.height);
    const rgba = ctx.getImageData(0, 0, width, height).data;
    const pixels = Float32Array.from({ length: width * height }, (_, i) => rgba[i * 4 + 3] / 255);
    const blurred = new Float32Array(pixels.length);
    blur(pixels, width, height, blurred, new Float32Array(pixels.length));
    const density = pixels.reduce((sum, pixel) => sum + pixel, 0) / pixels.length;
    return {
      char, density, contour: contours.has(char), tone: toneGlyphs.has(char),
      vector: describe(blurred, zones, new Float32Array(grid)),
      variants: offsets.map(([x, y]) => templateVariant(blurred, width, height, x, y)),
    };
  });
  const normalization = zones.map((_, z) => Math.max(0.06, ...glyphs.map(glyph => glyph.vector[z])));
  return { width, height, zones, glyphs, normalization, cell };
}

// Match broad value and sub-cell structure independently. Even stone faces get
// a consistent character, while sparse edges can follow the source geometry.
export function engraveGrid(ink, cols, rows, templates, contrast) {
  const { width, height, glyphs, zones } = templates;
  const stride = cols * width;
  const means = new Float32Array(cols * rows);
  const samples = new Float32Array(width * height);
  const vector = new Float32Array(zones.length);
  const maxDensity = Math.max(...glyphs.map(glyph => glyph.density));
  const glyphShapes = glyphs.map(glyph => centered(glyph.vector));

  function readCell(col, row) {
    let sum = 0;
    for (let y = 0; y < height; y++) {
      const start = (row * height + y) * stride + col * width;
      const pixels = ink.subarray(start, start + width);
      samples.set(pixels, y * width);
      for (const pixel of pixels) sum += pixel;
    }
    return sum / samples.length;
  }

  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) means[row * cols + col] = readCell(col, row);
  }

  const lines = [];
  for (let row = 0; row < rows; row++) {
    let line = '';
    for (let col = 0; col < cols; col++) {
      const mean = means[row * cols + col];
      let neighborSum = 0;
      let neighborCount = 0;
      let neighborPeak = 0;
      for (const [dx, dy] of neighbors) {
        const x = col + dx;
        const y = row + dy;
        if (x < 0 || x >= cols || y < 0 || y >= rows) continue;
        const neighbor = means[y * cols + x];
        neighborSum += neighbor;
        neighborCount++;
        neighborPeak = Math.max(neighborPeak, neighbor);
      }

      if (mean < 0.026 || (mean < 0.11 && neighborPeak < 0.07)) {
        line += ' ';
        continue;
      }

      readCell(col, row);
      describe(samples, zones, vector);
      const localMean = neighborCount ? neighborSum / neighborCount : mean;
      const value = Math.max(0, Math.min(1, mean + contrast * (mean - localMean)));
      const density = maxDensity * value ** 0.83;
      const shape = centered(vector);
      const edge = Math.min(1, Math.max(0, (shape.length - 0.10) * 1.6));
      const upright = mean >= 0.065 && mean < 0.45 && row > 0 && row + 1 < rows
        && means[(row - 1) * cols + col] > 0.065 && means[(row + 1) * cols + col] > 0.065
        && (col === 0 || col === cols - 1 ||
          means[row * cols + col - 1] + means[row * cols + col + 1] < mean * 0.75);
      let winner = ' ';
      let smallestError = Infinity;
      for (const [index, glyph] of glyphs.entries()) {
        const candidate = glyphShapes[index];
        let alignment = 0;
        for (let zone = 0; zone < shape.values.length; zone++) {
          alignment += shape.values[zone] * candidate.values[zone];
        }
        const tonalError = (density - glyph.density) ** 2;
        const shapeError = (1 - alignment) * 0.0025 * edge;
        const orientationError = directionalGlyphs.has(glyph.char) && !(upright && glyph.char === '|')
          ? Math.max(0, 0.8 - alignment) * (1.2 - edge) * 0.003
          : 0;
        const strokeError = strokeGlyphs.has(glyph.char) ? 0 : edge * (1 - mean) * 0.0006;
        const verticalError = upright && glyph.char !== '|' ? 0.007 : 0;
        const error = tonalError + shapeError + orientationError + strokeError + verticalError;
        if (error < smallestError) {
          smallestError = error;
          winner = glyph.char;
        }
      }
      line += winner;
    }
    lines.push(line);
  }
  return { lines, offset: [0, 0] };
}

function centered(vector) {
  const average = vector.reduce((sum, value) => sum + value, 0) / vector.length;
  const values = vector.map(value => value - average);
  const length = Math.hypot(...values);
  return { values: length > 0 ? values.map(value => value / length) : values, length };
}

function neighborhoodContrast(vector, zones, sample, dx, dy, width, height) {
  const face = (x, y, stepX, stepY, count) => {
    let sum = 0;
    for (let i = 0; i < count; i++) sum += sample(x + i * stepX, y + i * stepY);
    return sum / count;
  };
  for (let z = 0; z < zones.length; z++) {
    const { x, y } = zones[z];
    const verticalStart = dy + Math.floor(y / height * 3) * Math.floor(height / 3);
    const horizontalStart = dx + Math.floor(x / width * 2) * Math.floor(width / 2);
    const side = face(x < width / 2 ? dx - 1 : dx + width, verticalStart, 0, 1, Math.floor(height / 3));
    const cap = face(horizontalStart, y < height / 2 ? dy - 1 : dy + height, 1, 0, Math.floor(width / 2));
    const ink = vector[z];
    const reference = Math.max(ink, side * 0.85, cap * 0.85);
    if (reference > 0) vector[z] *= (ink / reference) ** 0.35;
  }
}

function shortlist(glyphs, vector, normalization, density, tone, indices, distances) {
  distances.fill(Infinity);
  for (let index = 0; index < glyphs.length; index++) {
    const glyph = glyphs[index];
    let shapeError = 0;
    for (let z = 0; z < vector.length; z++) {
      const delta = (vector[z] - glyph.vector[z]) / normalization[z];
      shapeError += delta * delta;
    }
    const densityError = density - glyph.density;
    const penalty = (!glyph.contour && glyph.char !== ' ' ? 0.026 * (1 - tone) : 0) +
      (glyph.tone ? 0 : 0.08 * tone);
    const distance = shapeError / vector.length * (1 - 0.79 * tone) +
      (1 + tone * 14) * densityError ** 2 + penalty;
    let slot = indices.length - 1;
    if (distance >= distances[slot]) continue;
    while (slot > 0 && distance < distances[slot - 1]) {
      distances[slot] = distances[slot - 1];
      indices[slot] = indices[slot - 1];
      slot--;
    }
    distances[slot] = distance;
    indices[slot] = index;
  }
}

function evaluate(glyph, target, targetEnergy, density, tone, shortlistError) {
  let best = Infinity;
  const densityError = density - glyph.density;
  for (const variant of glyph.variants) {
    const { positions, weights, energy, shift } = variant;
    let dot = 0;
    for (let i = 0; i < positions.length; i++) dot += target[positions[i]] * weights[i];
    const opacity = energy ? Math.max(0.65, Math.min(1.7, dot / energy)) : 0;
    const residual = targetEnergy - 2 * dot * opacity + energy * opacity ** 2;
    const error = residual / target.length * (1 - 0.91 * tone) + densityError ** 2 * (0.45 + 11 * tone) +
      0.023 * shortlistError + 0.0019 * shift +
      (!glyph.contour && glyph.char !== ' ' ? 0.002 * (1 - tone) : 0) + (glyph.tone ? 0 : 0.006 * tone);
    best = Math.min(best, error);
  }
  return best;
}

export function matchGrid(ink, sourceWidth, sourceHeight, cols, rows, templates, mode) {
  const { width, height, zones, glyphs, normalization } = templates;
  const cellInk = new Float32Array(width * height);
  const target = new Float32Array(cellInk.length);
  const scratch = new Float32Array(cellInk.length);
  const vector = new Float32Array(zones.length);
  const count = Math.min(shortlistSize, glyphs.length);
  const indices = new Uint16Array(count);
  const distances = new Float64Array(count);
  const maximumDensity = Math.max(...glyphs.map(glyph => glyph.density));
  const toneLimit = Math.max(0, ...glyphs.filter(glyph => glyph.tone).map(glyph => glyph.density)) || maximumDensity;
  const sample = (x, y) => x >= 0 && x < sourceWidth && y >= 0 && y < sourceHeight ? ink[y * sourceWidth + x] : 0;

  // Penalize ink that would be clipped by an offset, in the same units as cell errors.
  const integral = new Float64Array((sourceWidth + 1) * (sourceHeight + 1));
  const stride = sourceWidth + 1;
  for (let y = 0; y < sourceHeight; y++) {
    let rowEnergy = 0;
    for (let x = 0; x < sourceWidth; x++) {
      rowEnergy += ink[y * sourceWidth + x] ** 2;
      integral[(y + 1) * stride + x + 1] = integral[y * stride + x + 1] + rowEnergy;
    }
  }
  const totalEnergy = integral.at(-1);
  const originX = Math.floor((sourceWidth - width * cols) / 2);
  const originY = Math.floor((sourceHeight - height * rows) / 2);
  const candidates = offsets.map(([x, y]) => [x * Math.max(1, Math.round(width / 3)), y * Math.max(1, Math.round(height / 3))]);
  let best = { error: Infinity };
  for (const [shiftX, shiftY] of candidates) {
    const left = originX + shiftX;
    const top = originY + shiftY;
    const x0 = Math.max(0, Math.min(sourceWidth, left));
    const y0 = Math.max(0, Math.min(sourceHeight, top));
    const x1 = Math.max(0, Math.min(sourceWidth, left + cols * width));
    const y1 = Math.max(0, Math.min(sourceHeight, top + rows * height));
    const visibleEnergy = integral[y1 * stride + x1] - integral[y0 * stride + x1] -
      integral[y1 * stride + x0] + integral[y0 * stride + x0];
    let error = (totalEnergy - visibleEnergy) / cellInk.length;
    const lines = [];
    for (let row = 0; row < rows; row++) {
      let line = '';
      for (let col = 0; col < cols; col++) {
        const x = left + col * width;
        const y = top + row * height;
        let sum = 0;
        let peak = 0;
        let power = 0;
        for (let i = 0; i < cellInk.length; i++) {
          const pixel = sample(x + i % width, y + Math.floor(i / width));
          sum += pixel;
          power += pixel * pixel;
          peak = Math.max(peak, pixel);
          cellInk[i] = pixel;
        }
        const mean = sum / cellInk.length;
        if (peak < 0.12 || mean < 0.009) {
          line += ' ';
          continue;
        }

        // Strong local variation signals contours. Relatively even dark cells become tone.
        const deviation = Math.sqrt(Math.max(0, power / cellInk.length - mean ** 2));
        const interior = Math.max(0, Math.min(1, (mean - 0.055) * 4 - deviation * 3.8));
        const tone = mode === 'tone' ? 1 : mode === 'line' ? 0 : interior;
        const shapeDensity = Math.min(maximumDensity * 0.80, mean * 0.64);
        const tonalDensity = toneLimit * mean ** 0.90;
        const desiredDensity = shapeDensity * (1 - tone) + tonalDensity * tone;
        const contrast = 1 - tone;
        let adjustedSum = 0;
        for (let i = 0; i < cellInk.length; i++) {
          const pixel = cellInk[i];
          cellInk[i] = Math.max(0, pixel - mean * contrast * 0.58);
          adjustedSum += cellInk[i];
        }
        const scale = desiredDensity * cellInk.length / adjustedSum;
        for (let i = 0; i < cellInk.length; i++) cellInk[i] = Math.min(1, cellInk[i] * scale);
        blur(cellInk, width, height, target, scratch);
        describe(target, zones, vector);
        if (tone < 0.85) neighborhoodContrast(vector, zones, sample, x, y, width, height);
        shortlist(glyphs, vector, normalization, desiredDensity, tone, indices, distances);

        let targetEnergy = 0;
        for (const pixel of target) targetEnergy += pixel * pixel;
        let winner = ' ';
        let cellError = Infinity;
        for (let i = 0; i < indices.length; i++) {
          const glyph = glyphs[indices[i]];
          const distance = evaluate(glyph, target, targetEnergy, desiredDensity, tone, distances[i]);
          if (distance < cellError) {
            winner = glyph.char;
            cellError = distance;
          }
        }
        line += winner;
        error += cellError;
      }
      lines.push(line);
    }
    if (error < best.error) best = { lines, error, offset: [shiftX, shiftY] };
  }
  return best;
}
