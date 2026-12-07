import { describe, expect, it } from 'vitest'
import { createWater, RAMP } from '../src/water.ts'

const art = ['    ##    ', '   ####   ', '  ######  ', ' ######## ', '@@@@@@@@@@']

describe('water', () => {
  it('mirrors the drawing, lighter than the original, in printable ramp characters only', () => {
    const water = createWater(10, 4)
    const out: string[] = []
    water.render(art, 0, out)
    expect(out).toHaveLength(4)
    for (const row of out) {
      expect(row.length).toBeLessThanOrEqual(10)
      for (const mark of row) expect(RAMP).toContain(mark)
    }
    const ink = (rows: readonly string[]): number => rows.join('').replace(/ /g, '').length
    expect(ink(out)).toBeGreaterThan(0)
    expect(Math.max(...out.join('').split('').map((mark) => RAMP.indexOf(mark)))).toBeLessThan(RAMP.indexOf('@'))
  })

  it('is the same picture for the same time', () => {
    const a: string[] = []
    const b: string[] = []
    createWater(10, 4).render(art, 3.5, a)
    createWater(10, 4).render(art, 3.5, b)
    expect(a).toEqual(b)
  })

  it('carries a disturbance outwards and comes to rest', () => {
    const water = createWater(40, 12)
    const still: string[] = []
    const wide = art.map((row) => row.repeat(4))
    water.render(wide, 0, still)
    expect(water.step()).toBe(false)
    water.poke(20, 1, 2)
    expect(water.step()).toBe(true)
    const stirred: string[] = []
    water.render(wide, 0, stirred)
    expect(stirred).not.toEqual(still)
    let steps = 0
    while (water.step() && steps < 5000) steps++
    expect(steps).toBeLessThan(5000)
    const after: string[] = []
    water.render(wide, 0, after)
    expect(after).toEqual(still)
  })

  it('ignores a poke outside the water', () => {
    const water = createWater(10, 4)
    water.poke(-20, -20, 5)
    expect(water.step()).toBe(false)
  })
})
