import { describe, expect, it } from 'vitest'
import { Boil, startBreath } from '../src/ascii/boil.ts'
import { convert } from '../src/ascii/convert.ts'

function randomSource(): () => number {
  let state = 17
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 0x100000000
  }
}

describe('ASCII boil', () => {
  it('changes glyphs without changing tone samples or filling paper cells', () => {
    const cols = 90
    const rows = 30
    const tone = Uint8Array.from({ length: cols * rows * 2 }, (_, index) => {
      const col = index % cols
      return col % 3 === 0 || col > 80 ? 255 : (col * 5) % 255
    })
    const originalTone = tone.slice()
    const base = convert(tone, cols, rows)
    const boil = new Boil(randomSource())
    boil.sync(base, cols)
    const breath = startBreath(1, () => 0.1)
    for (let i = 0; i < 80; i++) boil.step(i / 6, breath)

    expect(tone).toEqual(originalTone)
    const changed = boil.text().split('\n')
    expect(changed).not.toEqual(base.map((line) => line.trimEnd()))
    for (let r = 0; r < rows; r++) {
      expect(changed[r].length).toBe(base[r].trimEnd().length)
      expect([...changed[r]].map((ch) => ch === ' ')).toEqual([...base[r].trimEnd()].map((ch) => ch === ' '))
    }
  })

  it('keeps variants where the ramp mark survived and leaves scene lettering literal', () => {
    const cols = 100
    const base = ['='.repeat(cols), 'An authored line.']
    const tone = new Uint8Array(cols * base.length * 2).fill(174)
    tone.fill(255, cols * 2)
    const boil = new Boil(randomSource())
    boil.sync(base, cols, tone)
    for (let i = 0; i < 20; i++) boil.step(i / 6)
    const [before, lettering] = boil.text().split('\n')
    expect(before).not.toBe(base[0])
    expect(lettering).toBe(base[1])

    const redrawn = ' ' + base[0].slice(1)
    boil.sync([redrawn, base[1]], cols, tone)
    expect(boil.text()).toBe(' ' + before.slice(1) + '\n' + lettering)
  })

  it('only updates rows that intersect the viewport', () => {
    const base = '='.repeat(100)
    const boil = new Boil(randomSource())
    boil.sync([base, base, base], 100)
    for (let i = 0; i < 20; i++) boil.step(i / 6, undefined, 1, 2)
    const [above, visible, below] = boil.text().split('\n')
    expect(above).toBe(base)
    expect(visible).not.toBe(base)
    expect(below).toBe(base)
  })
})
