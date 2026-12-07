import { describe, expect, it } from 'vitest'
import { createWaves, GRID } from '../src/ascii/waves.ts'

const W = 240
const H = 120
const CELL = 3
const cols = W / CELL
const rows = H / CELL

/** Vertical stripes: any sideways bend shows. */
function stripes(): Uint8Array {
  const tone = new Uint8Array(cols * rows)
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) tone[y * cols + x] = x % 8 < 4 ? 0 : 255
  return tone
}

describe('water over the figure', () => {
  it('is flat until it is touched, and then bends nothing', () => {
    const waves = createWaves(W, H)
    expect(waves.alive).toBe(false)
    expect(waves.step()).toBe(false)
    expect(waves.height(100, 50)).toBe(0)
    const src = stripes()
    const out = new Uint8Array(src.length)
    waves.refract(src, cols, rows, CELL, out)
    expect(out).toEqual(src)
  })

  it('bends the drawing where it was touched, smoothly and without noise', () => {
    const waves = createWaves(W, H)
    waves.poke(120, 60, 1)
    for (let i = 0; i < 6; i++) waves.step()
    const src = stripes()
    const out = new Uint8Array(src.length)
    waves.refract(src, cols, rows, CELL, out)
    const changed = (x0: number, x1: number): number => {
      let n = 0
      for (let y = 0; y < rows; y++) for (let x = x0; x < x1; x++) if (out[y * cols + x] !== src[y * cols + x]) n++
      return n
    }
    expect(changed(30, 50)).toBeGreaterThan(0)
    // far from the touch the water is still calm
    expect(changed(0, 4)).toBe(0)
    for (const v of out) expect(Number.isFinite(v)).toBe(true)
  })

  it('spreads outwards and comes to rest by itself', () => {
    const waves = createWaves(W, H)
    waves.poke(120, 60, 1)
    let near = 0
    let far = 0
    for (let i = 0; i < 20; i++) {
      waves.step()
      near = Math.max(near, Math.abs(waves.height(120, 60)))
      far = Math.max(far, Math.abs(waves.height(120 + GRID * 5, 60)))
    }
    expect(near).toBeGreaterThan(0)
    expect(far).toBeGreaterThan(0)
    let steps = 20
    while (waves.step() && steps < 2000) steps++
    expect(steps).toBeLessThan(600) // 20 seconds at 30 a second, at most
    expect(waves.alive).toBe(false)
    expect(waves.height(120, 60)).toBe(0)
  })

  it('stays low however hard it is poked', () => {
    const waves = createWaves(W, H)
    for (let i = 0; i < 40; i++) {
      waves.poke(60 + i * 3, 60, 1)
      waves.step()
    }
    let most = 0
    for (let y = 0; y < H; y += 4) for (let x = 0; x < W; x += 4) most = Math.max(most, Math.abs(waves.height(x, y)))
    expect(most).toBeLessThan(1.5)
  })

  it('is the same water for the same touches', () => {
    const run = (): number[] => {
      const waves = createWaves(W, H)
      waves.poke(50, 40, 0.7)
      for (let i = 0; i < 9; i++) waves.step()
      return [waves.height(60, 40), waves.height(10, 100)]
    }
    expect(run()).toEqual(run())
  })
})
