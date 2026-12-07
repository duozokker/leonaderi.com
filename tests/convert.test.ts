import { describe, expect, it } from 'vitest'
import { BOT, cellChar, convert, printable, RAMP, TOP, toneOf } from '../src/ascii/convert.ts'

/** The conversion exactly as the prototype (proto5/index.html) wrote it, in floats. */
function prototype(d: ArrayLike<number>, cols: number, rows: number): string[] {
  const out: string[] = []
  for (let r = 0; r < rows; r++) {
    let line = ''
    for (let c = 0; c < cols; c++) {
      const t = 1 - d[r * 2 * cols + c] / 255
      const b = 1 - d[(r * 2 + 1) * cols + c] / 255
      const m = (t + b) / 2
      if (m < 0.045) {
        line += ' '
        continue
      }
      if (t - b > 0.4 && b < 0.3) line += TOP[Math.min(3, 1 + Math.floor(t * 2.6))]
      else if (b - t > 0.4 && t < 0.3) line += BOT[Math.min(3, 1 + Math.floor(b * 2.6))]
      else line += RAMP[Math.min(9, Math.max(1, Math.round(Math.pow(m, 0.8) * 9)))]
    }
    out.push(line)
  }
  return out
}

/** A repeatable stream of numbers, so the test is the same every run. */
function stream(seed: number): () => number {
  let s = seed
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 2 ** 32
  }
}

const char = (top: number, bottom: number): string => String.fromCharCode(cellChar(top, bottom))

describe('tone to characters', () => {
  it('leaves paper blank and fills full ink with the darkest mark', () => {
    expect(char(255, 255)).toBe(' ')
    expect(char(0, 0)).toBe('@')
    expect(char(250, 250)).toBe(' ')
  })

  it('climbs the ramp as the tone darkens', () => {
    const marks = [...Array(256).keys()].reverse().map((v) => RAMP.indexOf(char(v, v)))
    for (let i = 1; i < marks.length; i++) expect(marks[i]).toBeGreaterThanOrEqual(marks[i - 1])
    expect(new Set(marks).size).toBe(RAMP.length)
  })

  it('ends an edge in the middle of a row with top-heavy and bottom-heavy marks', () => {
    expect(TOP).toContain(char(0, 255))
    expect(BOT).toContain(char(255, 0))
    expect(char(0, 255)).toBe('^')
    expect(char(255, 0)).toBe('_')
  })

  it('gives exactly what the prototype gives, cell for cell', () => {
    const next = stream(7)
    const cols = 97
    const rows = 41
    const tone = new Uint8Array(cols * rows * 2)
    for (let i = 0; i < tone.length; i++) {
      // a mix of paper, ink, soft tone and hard edges
      const k = next()
      tone[i] = k < 0.3 ? 255 : k < 0.45 ? 0 : Math.floor(next() * 256)
    }
    expect(convert(tone, cols, rows)).toEqual(prototype(tone, cols, rows))
  })

  it('writes rows of exactly `cols` printable ASCII characters', () => {
    const next = stream(3)
    const tone = Uint8Array.from({ length: 30 * 20 }, () => Math.floor(next() * 256))
    const rows = convert(tone, 30, 10)
    expect(rows).toHaveLength(10)
    for (const row of rows) {
      expect(row).toHaveLength(30)
      expect(row).toMatch(/^[\x20-\x7E]+$/)
    }
  })

  it('reads the red channel of RGBA pixels', () => {
    expect([...toneOf([10, 0, 0, 255, 200, 1, 1, 255])]).toEqual([10, 200])
  })

  it('lets nothing but printable ASCII through a rewrite', () => {
    expect(printable('aéb\tc')).toBe('a b c')
    expect(printable('plain')).toBe('plain')
  })
})
