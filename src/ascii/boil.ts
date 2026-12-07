import { cellChar } from './convert.ts'

export const BOIL_HZ = 6
const CALM_SHARE = 0.024
const BREATH_EXTRA_SHARE = 0.065
const BREATH_WIDTH = 40
const BREATH_CROSSING = 2.6
const BREATH_TAIL = 0.95
const BREATH_INTERVAL = [20, 40] as const

// Ink coverage from alpha sums in the bundled 400-weight JetBrains Mono at 10px
// in a 6×12 cell, rasterized at 4×. Sets stay within 2.1 percentage points;
// the top- and bottom-heavy marks also keep their ink in the same half.
const GLYPHS: Readonly<Record<string, string>> = {
  '.': '.-',
  ':': ':;',
  '-': '-.',
  '=': '=<>',
  '+': '+<>',
  '*': '*/\\()',
  '#': '#KOH',
  '%': '%08D',
  '@': '@W',
  "'": "'`",
  '"': '"^',
  '^': '^"',
  ',': ',_',
  '_': '_,',
}

type Row = { base: string; text: string; ink: number[] }
export type Breath = { readonly start: number; readonly x: number; readonly y: number }

export function nextBreath(t: number, random = Math.random): number {
  const [min, max] = BREATH_INTERVAL
  return t + min + random() * (max - min)
}

export function startBreath(t: number, random = Math.random): Breath {
  const angle = random() * 2 * Math.PI
  return { start: t, x: Math.cos(angle), y: Math.sin(angle) }
}

export function breathEnded(breath: Breath, t: number): boolean {
  return t >= breath.start + BREATH_CROSSING + BREATH_TAIL
}

export class Boil {
  private readonly rows: Row[] = []
  private readonly ends: number[] = []
  private readonly random: () => number
  private cols = 0

  constructor(random = Math.random) {
    this.random = random
  }

  /** Reuse every variant whose base mark survived the redraw. A scene's added lettering stays literal. */
  sync(baseRows: readonly string[], cols: number, rewrittenTone?: Uint8Array): void {
    if (cols !== this.cols) {
      this.cols = cols
      this.rows.length = 0
    }
    let total = 0
    for (let r = 0; r < baseRows.length; r++) {
      const base = baseRows[r].trimEnd()
      const before = this.rows[r]
      if (before?.base !== base) {
        const ink: number[] = []
        let text = ''
        for (let c = 0; c < base.length; c++) {
          const ch = base[c]
          const top = 2 * r * cols + c
          const drawn = !rewrittenTone || ch.charCodeAt(0) === cellChar(rewrittenTone[top], rewrittenTone[top + cols])
          if (drawn && GLYPHS[ch]) {
            ink.push(c)
            text += before?.base[c] === ch ? before.text[c] : ch
          } else {
            text += ch
          }
        }
        this.rows[r] = { base, ink, text }
      }
      total += this.rows[r].ink.length
      this.ends[r] = total
    }
    this.rows.length = baseRows.length
    this.ends.length = baseRows.length
  }

  private swap(index: number, accept?: (x: number, y: number) => boolean): void {
    // Locate the sampled inked cell among the cumulative row counts.
    let low = 0
    let high = this.ends.length - 1
    while (low < high) {
      const mid = (low + high) >>> 1
      if (index < this.ends[mid]) high = mid
      else low = mid + 1
    }
    const row = this.rows[low]
    const col = row.ink[index - (low ? this.ends[low - 1] : 0)]
    if (accept && !accept(col, low * 2)) return
    const group = GLYPHS[row.base[col]]
    const current = group.indexOf(row.text[col])
    const next = group[(current + 1 + Math.floor(this.random() * (group.length - 1))) % group.length]
    row.text = row.text.slice(0, col) + next + row.text.slice(col + 1)
  }

  step(t: number, breath?: Breath, first = 0, last = this.rows.length): void {
    const offset = this.ends[first - 1] ?? 0
    const count = (this.ends[last - 1] ?? 0) - offset
    if (count === 0) return
    for (let i = 0, swaps = Math.round(count * CALM_SHARE); i < swaps; i++) {
      this.swap(offset + Math.floor(this.random() * count))
    }
    if (!breath || breathEnded(breath, t)) return

    // Project the sheet along the band's direction, measuring both axes in cell widths.
    const x = breath.x * this.cols
    const y = breath.y * this.rows.length * 2
    const low = Math.min(0, x) + Math.min(0, y) - BREATH_WIDTH / 2
    const high = Math.max(0, x) + Math.max(0, y) + BREATH_WIDTH / 2
    const elapsed = t - breath.start
    const velocity = (high - low) / BREATH_CROSSING
    const front = low + elapsed * velocity
    const withinBand = (col: number, row: number): boolean => {
      const distance = front - (col * breath.x + row * breath.y)
      const core = Math.max(0, 1 - Math.abs(distance) / (BREATH_WIDTH / 2))
      const wake = distance > 0 ? 0.22 * Math.max(0, 1 - distance / (velocity * BREATH_TAIL)) : 0
      return this.random() < Math.max(core, wake)
    }
    for (let i = 0, swaps = Math.round(count * BREATH_EXTRA_SHARE); i < swaps; i++) {
      this.swap(offset + Math.floor(this.random() * count), withinBand)
    }
  }

  text(first = 0, last = this.rows.length): string {
    return this.rows.slice(first, last).map((row) => row.text).join('\n')
  }
}
