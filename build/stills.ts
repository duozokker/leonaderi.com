/**
 * Draws a still of every scene at build time, with the same drawing code the page runs, so the page shows
 * the figure without JavaScript. Run directly (`node build/stills.ts`) it prints the stills as JSON; the
 * Vite plugin in scenes-plugin.ts calls it that way, in a fresh process, so the drawings are always current.
 */
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createCanvas, GlobalFonts, loadImage } from '@napi-rs/canvas'
import { labelsMarkup } from '../src/ascii/labels.ts'
import { cssLength, type Viewport } from '../src/ascii/length.ts'
import { cellOf, drawTone, drawVeil, gridOf, NARROW_BELOW, preText, toRows, type Surface } from '../src/ascii/render.ts'
import type { Env, Scene } from '../src/ascii/types.ts'
import { berlinTime } from '../src/clock.ts'
import { sunAt } from '../src/sun.ts'

const root = resolve(import.meta.dirname, '..')

/** The windows the stills are drawn for. A wider or narrower window shows the middle of the still. */
export const WIDE: Viewport = { w: 1440, h: 900 }
export const NARROW: Viewport = { w: 390, h: 844 }

export type Still = {
  readonly cols: number
  readonly rows: number
  readonly w: number
  readonly h: number
  readonly text: string
  readonly labels: string
  /** The veil as a PNG data URL, or null. */
  readonly veil: string | null
}
export type SceneStill = {
  readonly id: string
  readonly cell: number
  readonly dark: boolean
  readonly height: { readonly wide: string; readonly narrow: string }
  readonly wide: Still
  readonly narrow: Still
  readonly compact?: Still
}

function surface(): Surface & { toDataURL(): string } {
  const canvas = createCanvas(1, 1)
  const g = canvas.getContext('2d') as unknown as CanvasRenderingContext2D
  return { canvas, g, toDataURL: () => canvas.toDataURL('image/png') }
}

async function plates(names: readonly string[]): Promise<Record<string, CanvasImageSource | undefined>> {
  const found: Record<string, CanvasImageSource | undefined> = {}
  for (const name of names) {
    for (const ext of ['png', 'webp', 'jpg']) {
      const file = resolve(root, 'public/plates', `${name}.${ext}`)
      if (!existsSync(file)) continue
      found[name] = (await loadImage(file)) as unknown as CanvasImageSource
      break
    }
  }
  return found
}

/**
 * The veil as the page lays it: opaque, paper where the scene hides the characters, neutral elsewhere
 * (white to darken on dark paper, black to lighten on light paper). See paintVeil in src/ascii/stage.ts.
 */
function opaqueVeil(veil: Surface & { toDataURL(): string }, dark: boolean): string {
  const { width, height } = veil.canvas
  const g = veil.g
  g.save()
  g.setTransform(1, 0, 0, 1, 0, 0)
  g.globalCompositeOperation = 'source-in'
  g.fillStyle = dark ? '#09090a' : '#fcfcfc'
  g.fillRect(0, 0, width, height)
  g.globalCompositeOperation = 'destination-over'
  g.fillStyle = dark ? '#fff' : '#000'
  g.fillRect(0, 0, width, height)
  g.restore()
  return veil.toDataURL()
}

/** The moment of every still: today at two in the afternoon in Berlin, a day with a soft shadow. */
export function stillMoment(today = new Date()): Date {
  const [y, m, d] = today.toISOString().slice(0, 10).split('-').map(Number)
  return berlinTime(y, m, d, 14, 0, 0)
}

export async function renderStills(scenes: readonly Scene[], date = stillMoment()): Promise<SceneStill[]> {
  GlobalFonts.registerFromPath(resolve(root, 'public/fonts/jetbrains-mono-latin.woff2'), 'JetBrains Mono')
  const tone = surface()
  const veil = surface()
  const sun = sunAt(date)
  const loaded = await plates(scenes.flatMap((scene) => scene.plates ?? []))

  const layout = (view: Viewport, narrow: boolean, only?: string): Still[] => {
    const heights = scenes.map((scene) => Math.round(cssLength(narrow ? scene.height.narrow : scene.height.wide, view)))
    const pageHeight = heights.reduce((a, b) => a + b, 0)
    let pageTop = 0
    return scenes.flatMap((scene, i) => {
      const top = pageTop
      pageTop += heights[i]
      if (only && scene.id !== only) return []
      const cell = cellOf(scene)
      const env: Env = {
        w: view.w,
        h: heights[i],
        cell,
        narrow,
        pageTop: top,
        pageHeight,
        date,
        second: Math.floor(date.getTime() / 1000),
        t: 0,
        sun,
        night: false,
        pointer: null,
        highlight: null,
        plates: loaded,
        still: true,
      }
      scene.step?.(env)
      const rows = toRows(scene, env, drawTone(scene, env, tone))
      const { cols } = gridOf(env.w, env.h, cell)
      const labels = labelsMarkup(scene.labels?.(env) ?? [], env.w, env.h, `${scene.id}-${only ? 'c' : narrow ? 'n' : 'w'}`)
      return { cols, rows: rows.length, w: env.w, h: env.h, text: preText(rows), labels, veil: drawVeil(scene, env, veil) ? opaqueVeil(veil, Boolean(scene.dark)) : null }
    })
  }

  const wide = layout(WIDE, false)
  const narrow = layout(NARROW, true)
  // The wide circle sits right of its text, so centering the 1440px still crops its vessels here.
  const [compact] = layout({ w: NARROW_BELOW, h: WIDE.h }, false, 'now')
  return scenes.map((scene, i) => ({
    id: scene.id,
    cell: cellOf(scene),
    dark: Boolean(scene.dark),
    height: scene.height,
    wide: wide[i],
    narrow: narrow[i],
    ...(scene.id === 'now' && { compact }),
  }))
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { stillScenes } = (await import('../src/figure/index.ts')) as { stillScenes: readonly Scene[] }
  process.stdout.write(JSON.stringify(await renderStills(stillScenes)))
}
