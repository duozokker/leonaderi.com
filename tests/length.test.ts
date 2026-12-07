import { describe, expect, it } from 'vitest'
import { cssLength } from '../src/ascii/length.ts'

const wide = { w: 1440, h: 900 }
const phone = { w: 390, h: 844 }

describe('scene heights as CSS lengths', () => {
  it('reads pixels and the viewport units', () => {
    expect(cssLength('760px', wide)).toBe(760)
    expect(cssLength('100svh', wide)).toBe(900)
    expect(cssLength('120vw', phone)).toBeCloseTo(468)
    expect(cssLength('2rem', wide)).toBe(32)
  })

  it('reads min, max, clamp and calc', () => {
    expect(cssLength('max(100svh, 760px)', wide)).toBe(900)
    expect(cssLength('max(100svh, 1000px)', wide)).toBe(1000)
    expect(cssLength('min(100vw, 600px)', phone)).toBe(390)
    expect(cssLength('clamp(400px, 50vh, 600px)', wide)).toBe(450)
    expect(cssLength('calc(100svh + 2 * 60px)', wide)).toBe(1020)
    expect(cssLength('calc((100vw - 32px) / 2)', phone)).toBe(179)
    expect(cssLength('round(down, max(86svh, 560px), 10px)', phone)).toBe(720)
    expect(cssLength('round(up, 721px, 10px)', phone)).toBe(730)
    expect(cssLength('round(13px, 5px)', phone)).toBe(15)
  })

  it('refuses what it cannot read', () => {
    expect(() => cssLength('auto', wide)).toThrow()
    expect(() => cssLength('10furlongs', wide)).toThrow()
    expect(() => cssLength('max(10px', wide)).toThrow()
  })
})
