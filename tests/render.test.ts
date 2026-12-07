import { createCanvas } from '@napi-rs/canvas'
import { describe, expect, it } from 'vitest'
import { renderStills } from '../build/stills.ts'
import { labelsMarkup } from '../src/ascii/labels.ts'
import { cellOf, drawTone, gridOf, preText, shadowOf, toRows, type Surface } from '../src/ascii/render.ts'
import type { Env, Scene } from '../src/ascii/types.ts'

function surface(): Surface {
  const canvas = createCanvas(1, 1)
  return { canvas, g: canvas.getContext('2d') as unknown as CanvasRenderingContext2D }
}

const env = (over: Partial<Env> = {}): Env => ({
  w: 120,
  h: 60,
  cell: 3,
  narrow: false,
  pageTop: 0,
  pageHeight: 60,
  date: new Date('2026-06-21T12:00:00Z'),
  second: 0,
  t: 0,
  sun: { el: -0.5, az: Math.PI },
  night: true,
  pointer: null,
  highlight: null,
  plates: {},
  still: true,
  ...over,
})

/** A black square in the middle of the box. */
const square: Scene = {
  id: 'square',
  height: { wide: '60px', narrow: '60px' },
  draw(g, e) {
    g.fillStyle = '#000'
    g.fillRect(e.w / 2 - 15, e.h / 2 - 15, 30, 30)
  },
}

describe('drawing a scene into characters', () => {
  it('covers the box with cells three wide and six tall', () => {
    expect(gridOf(1440, 900, 3)).toEqual({ cols: 480, rows: 150 })
    expect(gridOf(100, 100, 3)).toEqual({ cols: 34, rows: 17 })
    expect(cellOf(square)).toBe(3)
    expect(cellOf({ ...square, cell: 5 })).toBe(5)
  })

  it('draws in CSS pixels of the box and puts ink where the drawing is', () => {
    const rows = toRows(square, env(), drawTone(square, env(), surface()))
    expect(rows).toHaveLength(10)
    for (const row of rows) expect(row).toHaveLength(40)
    expect(rows[5][20]).toBe('@')
    expect(rows[0].trim()).toBe('')
    expect(rows[5].slice(0, 10).trim()).toBe('')
  })

  it('throws a faint shadow away from the sun by day, and none at night or in the dark sky', () => {
    const day = env({ night: false, sun: { el: 0.3, az: Math.PI } })
    const shadow = shadowOf(square, day)
    expect(shadow?.y).toBeLessThan(0) // sun in the south: the shadow falls north, up the sheet
    expect(Math.abs(shadow?.x ?? 1)).toBeLessThan(1e-9)
    expect(shadowOf(square, env())).toBeNull()
    expect(shadowOf({ ...square, dark: true }, day)).toBeNull()
    const lit = toRows(square, day, drawTone(square, day, surface())).join('')
    const dark = toRows(square, env(), drawTone(square, env(), surface())).join('')
    expect(lit.replace(/ /g, '').length).toBeGreaterThan(dark.replace(/ /g, '').length)
  })

  it('lets a scene rewrite characters, but only into printable ASCII of the same width', () => {
    const words: Scene = {
      ...square,
      rewrite(rows) {
        rows[0] = 'MAINZ é' // too short, and not ASCII
        rows[1] = 'x'.repeat(99) // too long
      },
    }
    const rows = toRows(words, env(), drawTone(words, env(), surface()))
    expect(rows[0]).toBe('MAINZ  '.padEnd(40))
    expect(rows[1]).toBe('x'.repeat(40))
  })

  it('writes the rows without trailing spaces', () => {
    expect(preText(['ab  ', '    ', ' c '])).toBe('ab\n\n c')
  })

  it('draws a still for the wide and the narrow window, with the box heights evaluated', async () => {
    const [still] = await renderStills([{ ...square, height: { wide: 'max(100svh, 760px)', narrow: '120vw' } }])
    expect(still.wide).toMatchObject({ w: 1440, h: 900, cols: 480, rows: 150 })
    expect(still.narrow).toMatchObject({ w: 390, h: 468, cols: 130, rows: 78 })
    expect(still.wide.text.split('\n')).toHaveLength(150)
    expect(still.wide.text).toMatch(/@/)
    expect(still.wide.veil).toBeNull()
  })

  it('hands every scene where its box sits in the whole figure', async () => {
    const seen: number[] = []
    const probe = (id: string): Scene => ({ ...square, id, height: { wide: '300px', narrow: '100px' }, draw: (_, e) => void seen.push(e.pageTop, e.pageHeight) })
    await renderStills([probe('a'), probe('b')])
    // wide: a at 0, b at 300, of 600 (each drawn once, without a shadow at night... or twice with one by day)
    expect(seen).toContain(300)
    expect(seen.filter((v) => v === 600).length).toBeGreaterThan(0)
  })
})

describe('labels', () => {
  it('sets straight labels as spans and circular ones as text on a path, escaped', () => {
    const html = labelsMarkup(
      [
        { text: 'A<B', x: 10, y: 20, align: 'middle', symbol: 'Sb' },
        { text: 'TOP', arc: { cx: 50, cy: 50, r: 40, from: -Math.PI / 2 } },
      ],
      100,
      100,
      'now-w',
      'Sb',
    )
    expect(html).toContain('A&lt;B')
    expect(html).toMatch(/<span class="lb sym on" data-symbol="Sb" style="left:10px;top:20px;/)
    expect(html).toMatch(/<path id="now-w-1" d="M50 10A40 40 0 0 1 /)
    expect(html).toContain('<textPath href="#now-w-1">TOP</textPath>')
  })

  it('turns text on the lower part of a circle round, so it reads from left to right', () => {
    const html = labelsMarkup([{ text: 'BOTTOM', arc: { cx: 0, cy: 0, r: 100, from: Math.PI / 2 } }], 10, 10, 'x')
    expect(html).toMatch(/A100 100 0 0 0 /)
  })

  it('marks nothing when nothing is pointed at', () => {
    expect(labelsMarkup([{ text: 'Mz', x: 0, y: 0, symbol: 'Mz' }], 1, 1, 'x')).not.toContain(' on')
  })
})
