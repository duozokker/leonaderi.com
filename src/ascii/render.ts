import { convert, printable, toneOf } from './convert.ts'
import type { Env, Scene } from './types.ts'

/**
 * The part of the pipeline that does not know about the page: draw a scene into its tone canvas (one
 * sample per half cell), with the figure's shadow, and turn the tone into rows of characters. It runs in
 * the browser and, with @napi-rs/canvas, at build time.
 */

export const DEFAULT_CELL = 3
/** Below this window width the page is laid out for phones (style.css uses the same number). */
export const NARROW_BELOW = 700

/** A 2D canvas: the page's or @napi-rs/canvas's. */
export type Surface = {
  readonly canvas: { width: number; height: number }
  readonly g: CanvasRenderingContext2D
}

export function cellOf(scene: Scene): number {
  return scene.cell && scene.cell > 0 ? scene.cell : DEFAULT_CELL
}

/** Character columns and rows that cover a box (the last ones may be cut off by the box). */
export function gridOf(w: number, h: number, cell: number): { cols: number; rows: number } {
  return { cols: Math.max(1, Math.ceil(w / cell)), rows: Math.max(1, Math.ceil(h / (cell * 2))) }
}

/** Shadow of the figure: CSS px of offset, away from the sun, longer when it stands low. Null when there is none. */
export function shadowOf(scene: Scene, env: Env): { x: number; y: number } | null {
  if (scene.dark || env.night || env.sun.el <= 0.03) return null
  const length = Math.min(7, 3 / Math.tan(env.sun.el))
  // the sheet is a map with north up: a sun in the south throws the shadow up the page
  return { x: -Math.sin(env.sun.az) * length, y: Math.cos(env.sun.az) * length }
}

/** How dark the shadow is, as a fraction of the figure's ink. */
export const SHADOW = 0.16

function prepare(s: Surface, cols: number, rows: number): void {
  if (s.canvas.width !== cols) s.canvas.width = cols
  if (s.canvas.height !== rows * 2) s.canvas.height = rows * 2
  const g = s.g
  g.setTransform(1, 0, 0, 1, 0, 0)
  g.globalAlpha = 1
  g.globalCompositeOperation = 'source-over'
}

/** Draws the scene (and its shadow) into the surface and returns the tone. */
export function drawTone(scene: Scene, env: Env, s: Surface, out?: Uint8Array): Uint8Array {
  const { cols, rows } = gridOf(env.w, env.h, env.cell)
  prepare(s, cols, rows)
  const g = s.g
  g.fillStyle = '#fff'
  g.fillRect(0, 0, cols, rows * 2)
  const scale = 1 / env.cell
  const shadow = shadowOf(scene, env)
  if (shadow) {
    g.save()
    g.setTransform(scale, 0, 0, scale, shadow.x * scale, shadow.y * scale)
    g.globalAlpha = SHADOW
    scene.draw(g, env)
    g.restore()
    g.globalAlpha = 1
  }
  g.save()
  g.setTransform(scale, 0, 0, scale, 0, 0)
  scene.draw(g, env)
  g.restore()
  return toneOf(g.getImageData(0, 0, cols, rows * 2).data, out)
}

/** Draws the scene's veil (black alpha = how much the paper covers the characters). False when it has none. */
export function drawVeil(scene: Scene, env: Env, s: Surface): boolean {
  if (!scene.veil) return false
  const { cols, rows } = gridOf(env.w, env.h, env.cell)
  prepare(s, cols, rows)
  s.g.clearRect(0, 0, cols, rows * 2)
  s.g.save()
  s.g.setTransform(1 / env.cell, 0, 0, 1 / env.cell, 0, 0)
  scene.veil(s.g, env)
  s.g.restore()
  return true
}

/** Characters from the tone, after the scene's own rewrite, guaranteed printable ASCII and `cols` wide. */
export function toRows(scene: Scene, env: Env, tone: ArrayLike<number>, out: string[] = []): string[] {
  const { cols, rows } = gridOf(env.w, env.h, env.cell)
  convert(tone, cols, rows, out)
  if (scene.rewrite) {
    scene.rewrite(out, env)
    for (let r = 0; r < rows; r++) {
      const row = printable(out[r] ?? '')
      out[r] = row.length === cols ? row : row.length > cols ? row.slice(0, cols) : row.padEnd(cols)
    }
    out.length = rows
  }
  return out
}

/** The rows as the text of a <pre>: trailing spaces dropped, so a copy is clean. */
export function preText(rows: readonly string[]): string {
  let text = ''
  for (let i = 0; i < rows.length; i++) text += (i ? '\n' : '') + rows[i].trimEnd()
  return text
}
