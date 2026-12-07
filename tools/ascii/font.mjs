import { openSync } from 'fontkit';

export const ASCII = Array.from({ length: 95 }, (_, i) => String.fromCharCode(i + 32)).join('');

export function readFont(path) {
  const font = openSync(path);
  const advance = font.glyphForCodePoint(32).advanceWidth;
  for (const char of ASCII) {
    const glyph = font.glyphForCodePoint(char.charCodeAt(0));
    if (!glyph.id || glyph.advanceWidth !== advance) {
      throw new Error('Font must cover every printable ASCII character with one fixed advance');
    }
  }
  return font;
}

export function cellGeometry(font, size, lineHeight) {
  const scale = size / font.unitsPerEm;
  const advance = font.glyphForCodePoint(32).advanceWidth * scale;
  const height = size * lineHeight;
  const os2 = font['OS/2'];
  const ascent = os2?.fsSelection.useTypoMetrics ? os2.typoAscender : font.ascent;
  const descent = os2?.fsSelection.useTypoMetrics ? os2.typoDescender : font.descent;
  const baseline = (height + (ascent + descent) * scale) / 2;
  return { advance, height, baseline, scale };
}

export function rowCount(cols, imageWidth, imageHeight, cell) {
  return Math.max(1, Math.round(cols * imageHeight / imageWidth * cell.advance / cell.height));
}

// Paint only the glyph mapped directly from ASCII. Kerning and substitutions never run.
export function paintGlyph(ctx, font, char, x, baseline, scaleX, scaleY = scaleX) {
  ctx.beginPath();
  const { commands } = font.glyphForCodePoint(char.charCodeAt(0)).path;
  for (const { command, args } of commands) {
    const points = [];
    for (let i = 0; i < args.length; i += 2) {
      points.push(x + args[i] * scaleX, baseline - args[i + 1] * scaleY);
    }
    ctx[command](...points);
  }
  ctx.fill();
}
