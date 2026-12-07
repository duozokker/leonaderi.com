/**
 * The Rhine: a wave simulation on the character grid that bends a mirror image of the drawing above it.
 *
 * The water holds a height for every character cell. Heights spread to their neighbours and die down
 * (a damped wave equation, two small steps per frame). A cell shows the character of the drawing
 * mirrored at the waterline, taken from a little further left or right where the surface is raised,
 * and printed a few steps lighter on the ramp. A slow sine keeps the surface alive when nobody touches it.
 */

/** From paper to the darkest mark. Drawings made with this ramp can be lightened one step at a time. */
export const RAMP = ' .:-=+*#%@'

const SPREAD = 0.24
const DAMPING = 0.985
const DRAIN = 0.996
/** Rows of drawing that one row of water covers: the mirror image is squeezed, as on real water. */
const SQUEEZE = 1.7

export type Water = {
  readonly cols: number
  readonly rows: number
  /** Raises the surface around a cell, as a finger or a raindrop would. */
  poke(col: number, row: number, amount: number): void
  /** Moves the simulation on by one frame. Returns false once the surface is flat again. */
  step(): boolean
  /**
   * Writes one string per water row into `out`. `art` are the rows of the drawing above the waterline
   * (the last one touches the water), each at least `cols` long. `time` is in seconds.
   */
  render(art: readonly string[], time: number, out: string[]): void
}

export function createWater(cols: number, rows: number): Water {
  const size = cols * rows
  const height = new Float32Array(size)
  const speed = new Float32Array(size)
  const codes = new Uint16Array(cols)
  const level = new Int8Array(128).fill(-1)
  for (let i = 0; i < RAMP.length; i++) level[RAMP.charCodeAt(i)] = i

  return {
    cols,
    rows,
    poke(col, row, amount) {
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -4; dx <= 4; dx++) {
          const x = col + dx
          const y = row + dy
          if (x < 0 || x >= cols || y < 0 || y >= rows) continue
          height[y * cols + x] += amount * Math.exp(-(dx * dx) / 8 - (dy * dy) / 2)
        }
      }
    },
    step() {
      let energy = 0
      for (let pass = 0; pass < 2; pass++) {
        for (let y = 0; y < rows; y++) {
          for (let x = 0; x < cols; x++) {
            const i = y * cols + x
            const around =
              height[x > 0 ? i - 1 : i] +
              height[x < cols - 1 ? i + 1 : i] +
              height[y > 0 ? i - cols : i] +
              height[y < rows - 1 ? i + cols : i]
            speed[i] = (speed[i] + SPREAD * (around - 4 * height[i])) * DAMPING
          }
        }
        energy = 0
        for (let i = 0; i < size; i++) {
          // The surface also sinks back by itself: a poke adds water, and it has to drain away.
          height[i] = (height[i] + speed[i]) * DRAIN
          energy += Math.abs(height[i]) + Math.abs(speed[i])
        }
      }
      if (energy < size * 1e-4) {
        height.fill(0)
        speed.fill(0)
        return false
      }
      return true
    },
    render(art, time, out) {
      const last = art.length - 1
      for (let y = 0; y < rows; y++) {
        const depth = y / rows
        const fade = 2 + Math.floor(depth * 3)
        for (let x = 0; x < cols; x++) {
          const h = height[y * cols + x]
          const swell = Math.sin(y * 0.8 - time * 1.4 + x * 0.02) * (0.6 + depth * 2.2)
          const from = last - Math.floor(y * SQUEEZE + h * 3)
          const at = x + Math.round(swell + h * 6)
          let mark = 0
          if (from >= 0 && from <= last && at >= 0 && at < cols) {
            const code = art[from].charCodeAt(at)
            mark = code < 128 && level[code] > 0 ? level[code] : 0
          }
          mark += Math.round(h * 2) - fade
          // Still water shows the picture in bands: every other row is fainter.
          if (((y + Math.floor(swell)) & 1) === 1 && mark < 5) mark -= 2
          codes[x] = RAMP.charCodeAt(mark <= 0 ? 0 : mark >= RAMP.length ? RAMP.length - 1 : mark)
        }
        out[y] = String.fromCharCode.apply(null, codes as unknown as number[]).trimEnd()
      }
    },
  }
}
