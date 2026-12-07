/**
 * Water over the whole figure: a damped wave on a coarse grid, poked by the pointer, whose slope bends the
 * tone samples before they become characters. The drawing refracts as if seen through a thin layer of water
 * and settles again. Calm and slow: nothing here is random, so nothing flickers.
 */

/** CSS pixels per grid point. */
export const GRID = 12
/** How fast a wave spreads (squared speed per step, stable below 0.5) and how much of it survives a step. */
const SPREAD = 0.16
const DAMPING = 0.978
/** The surface also sinks back by itself: a poke adds water, and it has to drain away. */
const DRAIN = 0.985
/** Viscosity: smooths the wave at the grid's own scale, so there is never a checkerboard. */
const VISCOSITY = 0.08
/** CSS pixels of displacement per unit of slope. */
const BEND = 64
/** Largest displacement in CSS pixels. */
const MOST = 12
/** The water counts as flat once nothing would move by more than this many CSS pixels. */
const REST = 0.3

export type Waves = {
  readonly cols: number
  readonly rows: number
  /** Raises the surface around a point (CSS px of the scene box). `amount` about 0..1. */
  poke(x: number, y: number, amount: number): void
  /** One step of the simulation (the renderer runs 30 a second). Returns false once the water is flat. */
  step(): boolean
  readonly alive: boolean
  /** Surface height at a point, about -1..1; 0 when flat. */
  height(x: number, y: number): number
  /**
   * Bends `src` (a tone of `w` x `h` samples, each `cell` CSS px square) by the slope of the surface into `out`.
   * Samples are read with bilinear filtering, so a slow wave moves the drawing smoothly.
   */
  refract(src: Uint8Array, w: number, h: number, cell: number, out: Uint8Array): void
}

export function createWaves(width: number, height: number): Waves {
  const cols = Math.max(2, Math.ceil(width / GRID) + 1)
  const rows = Math.max(2, Math.ceil(height / GRID) + 1)
  const size = cols * rows
  const h = new Float32Array(size)
  const v = new Float32Array(size)
  const lap = new Float32Array(size)
  // displacement per grid point in CSS px, filled by refract
  const dx = new Float32Array(size)
  const dy = new Float32Array(size)
  let alive = false

  const at = (a: Float32Array, x: number, y: number): number => {
    const gx = Math.min(cols - 1.001, Math.max(0, x / GRID))
    const gy = Math.min(rows - 1.001, Math.max(0, y / GRID))
    const x0 = gx | 0
    const y0 = gy | 0
    const fx = gx - x0
    const fy = gy - y0
    const i = y0 * cols + x0
    return (a[i] * (1 - fx) + a[i + 1] * fx) * (1 - fy) + (a[i + cols] * (1 - fx) + a[i + cols + 1] * fx) * fy
  }

  function laplace(a: Float32Array, out: Float32Array): void {
    for (let y = 0; y < rows; y++) {
      const up = y > 0 ? -cols : 0
      const down = y < rows - 1 ? cols : 0
      for (let x = 0; x < cols; x++) {
        const i = y * cols + x
        const l = x > 0 ? i - 1 : i
        const r = x < cols - 1 ? i + 1 : i
        out[i] = a[l] + a[r] + a[i + up] + a[i + down] - 4 * a[i]
      }
    }
  }

  return {
    cols,
    rows,
    get alive() {
      return alive
    },
    poke(x, y, amount) {
      const gx = x / GRID
      const gy = y / GRID
      // water that is already high takes less: however hard it is stirred, it stays low
      amount *= Math.max(0, 1 - Math.abs(at(h, x, y)) / 0.8)
      if (amount <= 0) return
      const reach = 3
      for (let j = Math.floor(gy - reach); j <= Math.ceil(gy + reach); j++) {
        if (j < 0 || j >= rows) continue
        for (let i = Math.floor(gx - reach); i <= Math.ceil(gx + reach); i++) {
          if (i < 0 || i >= cols) continue
          const d2 = (i - gx) ** 2 + (j - gy) ** 2
          v[j * cols + i] -= amount * 0.32 * Math.exp(-d2 / 2.2)
        }
      }
      alive = true
    },
    step() {
      if (!alive) return false
      laplace(h, lap)
      for (let i = 0; i < size; i++) v[i] = (v[i] + SPREAD * lap[i]) * DAMPING
      laplace(v, lap)
      let most = 0
      for (let i = 0; i < size; i++) {
        v[i] += VISCOSITY * lap[i]
        h[i] = (h[i] + v[i]) * DRAIN
      }
      // the steepest slope decides whether anything still visibly bends
      for (let y = 1; y < rows; y++) {
        for (let x = 1; x < cols; x++) {
          const i = y * cols + x
          const m = Math.max(Math.abs(h[i] - h[i - 1]), Math.abs(h[i] - h[i - cols]))
          if (m > most) most = m
        }
      }
      if (most * BEND < REST) {
        h.fill(0)
        v.fill(0)
        alive = false
      }
      return alive
    },
    height(x, y) {
      return alive ? at(h, x, y) : 0
    },
    refract(src, w, hh, cell, out) {
      if (!alive) {
        out.set(src)
        return
      }
      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
          const i = y * cols + x
          const l = x > 0 ? h[i - 1] : h[i]
          const r = x < cols - 1 ? h[i + 1] : h[i]
          const u = y > 0 ? h[i - cols] : h[i]
          const d = y < rows - 1 ? h[i + cols] : h[i]
          dx[i] = Math.max(-MOST, Math.min(MOST, ((r - l) / 2) * BEND))
          dy[i] = Math.max(-MOST, Math.min(MOST, ((d - u) / 2) * BEND))
        }
      }
      const inv = cell / GRID
      for (let sy = 0; sy < hh; sy++) {
        const gy = Math.min(rows - 1.001, (sy + 0.5) * inv)
        const y0 = gy | 0
        const fy = gy - y0
        for (let sx = 0; sx < w; sx++) {
          const gx = Math.min(cols - 1.001, (sx + 0.5) * inv)
          const x0 = gx | 0
          const fx = gx - x0
          const i = y0 * cols + x0
          const ox = (dx[i] * (1 - fx) + dx[i + 1] * fx) * (1 - fy) + (dx[i + cols] * (1 - fx) + dx[i + cols + 1] * fx) * fy
          const oy = (dy[i] * (1 - fx) + dy[i + 1] * fx) * (1 - fy) + (dy[i + cols] * (1 - fx) + dy[i + cols + 1] * fx) * fy
          const o = sy * w + sx
          if (ox * ox + oy * oy < 0.01) {
            out[o] = src[o]
            continue
          }
          // sample the tone where the bent ray lands
          let px = sx + ox / cell
          let py = sy + oy / cell
          px = px < 0 ? 0 : px > w - 1.001 ? w - 1.001 : px
          py = py < 0 ? 0 : py > hh - 1.001 ? hh - 1.001 : py
          const ix = px | 0
          const iy = py | 0
          const ax = px - ix
          const ay = py - iy
          const k = iy * w + ix
          const k2 = iy < hh - 1 ? k + w : k
          const top = src[k] + (src[k + 1] - src[k]) * ax
          const bot = src[k2] + (src[k2 + 1] - src[k2]) * ax
          out[o] = top + (bot - top) * ay
        }
      }
    },
  }
}
