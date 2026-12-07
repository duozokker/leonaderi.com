/**
 * Dusk: the band between Mainz and the night sky, where the paper darkens into night, drawn the
 * way an engraver darkens a sky. Generated at build time and inlined as text and markup, so it
 * shows without JavaScript and is crisp at any width.
 *
 * Read from the bottom up: empty paper; stipple and short hatching strokes in dark ink that grow
 * denser along a character ramp (each cell chosen with an ordered-dither threshold, so the tone
 * between two ramp steps is a mix of both, never a band); then ruled lines across the window,
 * one per row, that thicken by whole pixels until they merge into night (so there is no seam:
 * the ground never flips, the lines simply close); then light strokes on the night that thin out
 * into stars.
 */

/** Dark marks on paper and light marks on night, from none to densest. */
export const RAMP = ' .-='
/** Share of a cell each mark covers in JetBrains Mono (measured at 8 px, 2x). */
export const COVERAGE: Readonly<Record<string, number>> = { ' ': 0, '.': 0.028, '-': 0.034, '=': 0.095, "'": 0.036 }

/** A 16-step ordered (bit-reversed) sequence; each row is shifted, so every row holds every step. */
const ORDER = [0, 8, 4, 12, 2, 10, 6, 14, 1, 9, 5, 13, 3, 11, 7, 15]

/** The ordered-dither threshold of a cell, in [0, 1). Every run of 16 cells in a row is balanced. */
export function threshold(col: number, row: number): number {
  return (ORDER[(col + row * 5) & 15] + 0.5) / 16
}

function hash(col: number, row: number): number {
  let h = Math.imul(col, 374761393) ^ Math.imul(row, 668265263)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

function clamp(x: number): number {
  return Math.min(1, Math.max(0, x))
}

/** Smooth value noise along a row: `scale` columns per lattice step. */
function noise(x: number, row: number, scale: number): number {
  const g = x / scale
  const i = Math.floor(g)
  const f = g - i
  const u = f * f * (3 - 2 * f)
  const a = hash(i, row * 31 + 7)
  return a + (hash(i + 1, row * 31 + 7) - a) * u
}

/** Picks the ramp mark whose coverage mixes to `target` under the threshold `t`. */
function mark(target: number, t: number): string {
  for (let i = 1; i < RAMP.length; i++) {
    const lo = COVERAGE[RAMP[i - 1]]
    const hi = COVERAGE[RAMP[i]]
    if (target <= hi) return (target - lo) / (hi - lo) > t ? RAMP[i] : RAMP[i - 1]
  }
  return RAMP[RAMP.length - 1]
}

export type DuskRow =
  | { kind: 'night'; text: string }
  | { kind: 'rule'; /** Share of the row the line covers, in whole pixels of a 10 px row. */ cover: number }
  | { kind: 'paper'; text: string }

export type Dusk = { cols: number; rows: DuskRow[] }

/** Heights (0 bottom, 1 top) where the strokes start, the ruled lines start and end, and the stars end. */
const MARKS_FROM = 0.06
const RULES_FROM = 0.4
const RULES_TO = 0.53
const MARKS_TO = 0.86

/** How dark a row is on average (0 paper, 1 night). */
export function rowDarkness(row: DuskRow): number {
  if (row.kind === 'rule') return row.cover
  let ink = 0
  for (const ch of row.text) ink += COVERAGE[ch] ?? 0.05
  const mean = row.text.length ? ink / row.text.length : 0
  return row.kind === 'paper' ? mean : 1 - mean
}

/**
 * Generates the band, rows from the top (night) to the bottom (paper). Deterministic: the same
 * size gives the same band. Columns are centred, so a wide band can be clipped by a narrow
 * window on both sides and the middle stays the same.
 */
export function makeDusk(cols: number, rows: number): Dusk {
  const out: DuskRow[] = []
  const half = Math.floor(cols / 2)
  const densest = COVERAGE[RAMP[RAMP.length - 1]]
  for (let r = 0; r < rows; r++) {
    const u = rows > 1 ? (rows - 1 - r) / (rows - 1) : 0
    if (u >= RULES_FROM && u < RULES_TO) {
      // Ruled lines: from a hairline to almost closed, in whole pixels of a 10 px row.
      const k = (u - RULES_FROM) / (RULES_TO - RULES_FROM)
      out.push({ kind: 'rule', cover: Math.round(1 + k * 8) / 10 })
      continue
    }
    const paper = u < RULES_FROM
    // How much ink the row aims for: rising towards the rules from both sides.
    const aim = paper
      ? densest * clamp((u - MARKS_FROM) / (RULES_FROM - MARKS_FROM)) ** 1.6
      : densest * clamp((MARKS_TO - u) / (MARKS_TO - RULES_TO)) ** 2.2
    // Strokes cluster into short horizontal runs, like the line fragments of an engraving.
    // Each row's mean is removed, so the row still averages to its aim.
    const wave: number[] = []
    let sum = 0
    for (let c = 0; c < cols; c++) {
      const v = noise(c - half + 4096, r, 9) - 0.5
      wave.push(v)
      sum += v
    }
    const mean = sum / cols
    // The clustering eases off as the row fills up, so no cell ever asks for more than the
    // densest mark (which keeps the rise of each row's ink exact).
    const spread = 1.8 * (1 - aim / densest)
    let text = ''
    for (let c = 0; c < cols; c++) {
      const x = c - half + 4096
      let ch = mark(aim * (1 + spread * (wave[c] - mean)), threshold(x, r))
      // Stars: where the light strokes have thinned out, a few remain.
      if (!paper && ch === ' ' && u > 0.62 && hash(x, r) < 0.005 * clamp((u - 0.62) / 0.3)) {
        ch = hash(r, x) < 0.75 ? '.' : "'"
      }
      text += ch
    }
    out.push(paper ? { kind: 'paper', text } : { kind: 'night', text })
  }
  return { cols, rows: out }
}

/**
 * The band as markup: the night rows in one pre (night ground, light ink), the ruled lines as
 * empty rows whose line thickness is a custom property, the paper rows in a second pre, and the
 * life line carried on in light dots over the night rows.
 */
export function duskHtml(dusk: Dusk): string {
  const pre = (kind: 'night' | 'paper'): string =>
    dusk.rows
      .filter((row) => row.kind === kind)
      .map((row) => (row.kind === kind ? row.text : ''))
      .join('\n')
  const rules = dusk.rows
    .filter((row) => row.kind === 'rule')
    .map((row) => `<i style="--cover: ${row.kind === 'rule' ? row.cover : 0}"></i>`)
    .join('')
  const night = dusk.rows.filter((row) => row.kind === 'night').length
  return (
    `<pre class="dusk-night">${pre('night')}</pre>` +
    `<div class="dusk-rules">${rules}</div>` +
    `<pre class="dusk-paper">${pre('paper')}</pre>` +
    `<i class="dusk-line" style="--rows: ${night}"></i>`
  )
}
