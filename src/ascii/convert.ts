/**
 * Tone to characters.
 *
 * The tone is a grey image with two samples per character cell, one above the other: `cols` wide and
 * `rows * 2` tall, one byte per sample, 255 for paper and 0 for full ink. A cell whose two halves are about
 * equally dark takes a character from the ramp; a cell that is dark only at the top or only at the bottom
 * takes a top-heavy or a bottom-heavy mark, so an edge can end in the middle of a row.
 */

/** From paper to the darkest mark. */
export const RAMP = ' .:-=+*#%@'
/** Marks that sit high in the cell, and marks that sit low, from light to heavy. */
export const TOP = ' \'"^'
export const BOT = ' .,_'

const code = (text: string): number[] => [...text].map((ch) => ch.charCodeAt(0))
const RAMP_CODES = code(RAMP)
const TOP_CODES = code(TOP)
const BOT_CODES = code(BOT)
const SPACE = 32

/** Ramp character for the summed ink of both halves (0..510), with the same curve as the prototype. */
const BY_SUM = new Uint8Array(511)
for (let s = 0; s <= 510; s++) {
  const m = s / 510
  BY_SUM[s] = m < 0.045 ? SPACE : RAMP_CODES[Math.min(9, Math.max(1, Math.round(Math.pow(m, 0.8) * 9)))]
}

/** The character for one cell from the paper value (0..255, 255 = paper) of its top and bottom half. */
export function cellChar(top: number, bottom: number): number {
  const t = 255 - top
  const b = 255 - bottom
  const sum = t + b
  if (sum < 0.045 * 510) return SPACE
  // t - b > 0.4 and b < 0.3, in units of 1/255
  if (t - b > 102 && b < 76.5) return TOP_CODES[Math.min(3, 1 + Math.floor((t / 255) * 2.6))]
  if (b - t > 102 && t < 76.5) return BOT_CODES[Math.min(3, 1 + Math.floor((b / 255) * 2.6))]
  return BY_SUM[Math.round(sum)]
}

/** Turns a tone (cols x rows*2 samples) into `rows` strings of exactly `cols` printable ASCII characters. */
export function convert(tone: ArrayLike<number>, cols: number, rows: number, out: string[] = []): string[] {
  const line = new Array<number>(cols)
  for (let r = 0; r < rows; r++) {
    const top = r * 2 * cols
    const bottom = top + cols
    for (let c = 0; c < cols; c++) line[c] = cellChar(tone[top + c], tone[bottom + c])
    out[r] = String.fromCharCode.apply(null, line)
  }
  out.length = rows
  return out
}

/** The red channel of RGBA pixels (the drawings are grey on white), as a tone. */
export function toneOf(rgba: ArrayLike<number>, out?: Uint8Array): Uint8Array {
  const n = rgba.length >> 2
  const tone = out && out.length === n ? out : new Uint8Array(n)
  for (let i = 0; i < n; i++) tone[i] = rgba[i << 2]
  return tone
}

/** Replaces anything that is not printable ASCII with a space (a rewrite may not smuggle in other characters). */
export function printable(row: string): string {
  return /[^\x20-\x7E]/.test(row) ? row.replace(/[^\x20-\x7E]/g, ' ') : row
}
