/**
 * The three cities on the trunk. Each is a place one comes upon: a plate that dissolves into the paper,
 * beside or on the axis of the sheet, under a seal from which two arms rise.
 */

import type { Env, Label, Scene } from '../ascii/types.ts'
import { type G, clamp } from './ink.ts'
import { ARMS, HEIGHT, type Rect, type Sheet, clearZone, drawArms, drawSeal, drawTrunk, sheet } from './sheet.ts'

/**
 * The plates: files in public/plates, their size in pixels, and the points the drawing hangs them by (as
 * shares of their width and height): `axis` is the point that sits on the trunk, `top` the height at which
 * the trunk meets the picture. To swap a picture, change its entry here and nothing else: the layouts work
 * with any size and proportion.
 */
export const PLATES = {
  /** Mainz Cathedral from the market side. It stands beside the trunk. */
  mainz: { w: 720, h: 368, axis: 0.5, top: 0 },
  /** The Lion Gate; the axis runs through its open middle. */
  darmstadt: { w: 800, h: 377, axis: 0.492, top: 0 },
  /**
   * The Körnerpark from the lawn: the ivy wall with the house above it. The axis runs through the middle
   * window; `top` is the ridge of the roof.
   */
  berlin: { w: 1000, h: 626, axis: 0.516, top: 0.05 },
} as const

type PlateName = keyof typeof PLATES

/** The plate each city stands on. */
export const CITY_PLATE = { mainz: 'mainz', darmstadt: 'darmstadt', berlin: 'berlin' } as const

type Placed = Rect & { readonly name: PlateName }

/** Places a plate `width` wide so that its axis point sits on `x` and its upper edge on `y`. */
function place(name: PlateName, x: number, y: number, width: number): Placed {
  const p = PLATES[name]
  return { name, x: Math.round(x - p.axis * width), y: Math.round(y), w: width, h: (width * p.h) / p.w }
}

function drawPlate(g: G, env: Env, at: Placed, tone = 1): boolean {
  const image = env.plates[at.name]
  if (!image) return false
  g.save()
  g.imageSmoothingEnabled = true
  g.imageSmoothingQuality = 'high'
  // Multiplied, not set: the renderer draws the whole scene once more, pale, as its shadow.
  g.globalAlpha *= tone
  g.drawImage(image, at.x, at.y, at.w, at.h)
  g.restore()
  return true
}

/* Seals */

type SealSpec = { readonly symbol: string; readonly name: string; readonly years: string }

const SEALS: Record<'mainz' | 'darmstadt' | 'berlin', SealSpec> = {
  mainz: { symbol: 'Mz', name: 'MAINZ', years: '–2021' },
  darmstadt: { symbol: 'Da', name: 'DARMSTADT', years: '2021–2024' },
  berlin: { symbol: 'Be', name: 'BERLIN', years: '2025–' },
}

function sealRadius(env: Env): number {
  return env.narrow ? clamp(Math.min(env.w, 760) * 0.075, 26, 38) : 38
}

function sealLabels(env: Env, s: Sheet, id: 'mainz' | 'darmstadt' | 'berlin', y: number): Label[] {
  const spec = SEALS[id]
  const r = sealRadius(env)
  // The lettering stands on the side away from the text block.
  const side = env.narrow ? -1 : s.zone && s.zone.x > s.axis ? -1 : 1
  const x = s.axis + side * (r + 16)
  const align = side < 0 ? 'end' : 'start'
  const out: Label[] = [{ text: spec.symbol, x: s.axis, y, align: 'middle', size: r < 32 ? 11 : 13, spacing: 0.4 }]
  if (env.narrow) {
    out.push({ text: spec.name, x, y, align: 'end', spacing: 2.4 })
    out.push({ text: spec.years, x: s.axis + r + 16, y, align: 'start', tone: 'grey' })
  } else {
    out.push({ text: spec.name, x, y: y - 8, align, spacing: 2.4 })
    out.push({ text: spec.years, x, y: y + 8, align, tone: 'grey' })
  }
  return out
}

/* The Rhine */

/**
 * The river under the cathedral: the plate mirrored at the waterline, squeezed, and carried on a slow swell.
 * It is the one place on the sheet where water moves, and it moves by itself.
 */
function drawRhine(g: G, env: Env, at: Placed, depth: number): void {
  const image = env.plates[at.name]
  if (!image) return
  const waterline = at.y + at.h - 2
  const p = PLATES[at.name]
  const t = env.t
  const row = 3
  const squeeze = 0.46
  g.save()
  g.imageSmoothingEnabled = true
  // Multiplied, not set: the renderer draws the whole scene once more, pale, as its shadow.
  const base = g.globalAlpha
  const perPixel = p.h / at.h
  for (let k = 0; k * row < depth; k++) {
    const d = k * row
    const share = d / depth
    const height = (row / squeeze) * perPixel
    const sy = p.h - (d / squeeze) * perPixel - height
    if (sy < 0) break
    const swell = Math.sin(k * 0.47 - t * 0.7) * (1.2 + share * 6) + Math.sin(k * 0.19 + t * 0.31) * 3 * share
    // Every third strip is left pale: the mirror lies in lines, like water.
    g.globalAlpha = base * (0.62 - 0.56 * share) * (k % 3 === 2 ? 0.3 : 1)
    g.drawImage(image, 0, sy, p.w, height, at.x + swell, waterline + d, at.w, row)
  }
  g.restore()
}

/* Layouts */

type MainzLayout = { seal: number; dom: Placed; water: number }

/** The widest a plate may be so that neither side of it leaves the window by more than `over`. */
function fit(env: Env, s: Sheet, name: PlateName, most: number, over: number): number {
  const a = PLATES[name].axis
  return Math.min(most, (env.w - s.axis + over) / (1 - a), (s.axis + over) / a)
}

const heightOf = (name: PlateName, width: number): number => (width * PLATES[name].h) / PLATES[name].w

/** On windows wider than 1440 pixels the pictures grow with the window, up to half as large again. */
const grown = (env: Env, width: number): number => width * clamp(env.w / 1440, 1, 1.5)

function mainzLayout(env: Env, s: Sheet): MainzLayout {
  if (env.narrow) {
    const w = Math.min(env.w, 760)
    // The seal, then the cathedral over its mirror.
    const seal = 150
    return { seal, dom: place('mainz', s.axis, seal + 62, w * 1.1), water: w * 0.24 }
  }
  // The cathedral stands left of the trunk, under the seal's left arm, over the river.
  const seal = Math.round(env.h * 0.3)
  const water = 210
  const right = s.axis - 132
  const top = seal - 56
  // As large as the window lets it be, while its mirror still ends inside the box.
  const width = Math.min(grown(env, 900), right - 16, ((env.h - 20 - water - top) * PLATES.mainz.w) / PLATES.mainz.h)
  return { seal, dom: { name: 'mainz', x: right - width, y: top, w: width, h: heightOf('mainz', width) }, water }
}

/**
 * The widest a picture standing on `bottom` may be while the text keeps its paper: it stays under the block
 * (as tall as that is with every second line showing), or clear of its column.
 */
function beside(s: Sheet, name: PlateName, most: number, bottom: number): number {
  const z = s.zone
  if (!z) return most
  const p = PLATES[name]
  const under = ((bottom - (z.y + z.h + 10)) * p.w) / p.h
  const clear = z.x === 0 ? (s.axis - z.w - 10) / p.axis : (z.x - 10 - s.axis) / (1 - p.axis)
  return Math.min(most, Math.max(under, clear))
}

function gateLayout(env: Env, s: Sheet): { seal: number; gate: Placed } {
  if (env.narrow) return { seal: 150, gate: place('darmstadt', s.axis, 228, Math.min(env.w, 760) * 1.5) }
  // Under the text, as wide as the window lets it be.
  const seal = Math.round(env.h * 0.3)
  const bottom = env.h - 48
  const width = beside(s, 'darmstadt', fit(env, s, 'darmstadt', grown(env, 1080), 46), bottom)
  return { seal, gate: place('darmstadt', s.axis, bottom - heightOf('darmstadt', width), width) }
}

function parkLayout(env: Env, s: Sheet): { seal: number; park: Placed } {
  if (env.narrow) return { seal: 150, park: place('berlin', s.axis, 222, Math.min(env.w, 760) * 1.3) }
  const seal = Math.round(env.h * 0.3)
  const bottom = env.h - 36
  const width = beside(s, 'berlin', fit(env, s, 'berlin', grown(env, 1100), 30), bottom)
  return { seal, park: place('berlin', s.axis, bottom - heightOf('berlin', width), width) }
}

/* Scenes */

/** The cathedral's bell: where a press began, the second it last rang, and what is waiting to be played. */
const bell = { press: null as { x: number; y: number } | null, rang: -Infinity, sounds: [] as string[] }
/** It rings at most once in this many seconds. */
const BELL_REST = 4

/** Forgets the bell: for tests. */
export function resetBell(): void {
  bell.press = null
  bell.rang = -Infinity
  bell.sounds = []
}

export const mainz: Scene = {
  id: 'mainz',
  plates: [CITY_PLATE.mainz],
  fps: 10,
  height: HEIGHT.mainz,
  draw(g, env) {
    const s = sheet('mainz', env)
    const at = mainzLayout(env, s)
    const r = sealRadius(env)
    drawRhine(g, env, at.dom, at.water)
    drawPlate(g, env, at.dom)
    clearZone(g, s)
    drawArms(g, env, s, ARMS.mainz, at.seal)
    drawTrunk(g, s, 0, env.h, [at.seal])
    drawSeal(g, s.axis, at.seal, r)
  },
  labels(env) {
    const s = sheet('mainz', env)
    return sealLabels(env, s, 'mainz', mainzLayout(env, s).seal)
  },
  input(event, env) {
    // A click or a tap on the cathedral rings its bell. The gesture is never taken: a drag still selects text.
    if (event.type === 'down') {
      bell.press = { x: event.x, y: event.y }
      return false
    }
    if (event.type === 'move') return false
    const from = bell.press
    bell.press = null
    if (event.type !== 'up' || !from || Math.hypot(event.x - from.x, event.y - from.y) > 6) return false
    const { dom } = mainzLayout(env, sheet('mainz', env))
    if (event.x < dom.x || event.x > dom.x + dom.w || event.y < dom.y || event.y > dom.y + dom.h) return false
    if (env.second - bell.rang < BELL_REST) return false
    bell.rang = env.second
    bell.sounds.push('bell')
    // True, so that the renderer comes round at once and plays it.
    return true
  },
  step() {
    if (bell.sounds.length === 0) return
    const out = bell.sounds
    bell.sounds = []
    return out
  },
}

export const darmstadt: Scene = {
  id: 'darmstadt',
  plates: [CITY_PLATE.darmstadt],
  height: HEIGHT.darmstadt,
  draw(g, env) {
    const s = sheet('darmstadt', env)
    const at = gateLayout(env, s)
    drawPlate(g, env, at.gate)
    clearZone(g, s)
    drawArms(g, env, s, ARMS.darmstadt, at.seal)
    drawTrunk(g, s, 0, env.h, [at.seal])
    drawSeal(g, s.axis, at.seal, sealRadius(env))
  },
  labels(env) {
    const s = sheet('darmstadt', env)
    return sealLabels(env, s, 'darmstadt', gateLayout(env, s).seal)
  },
}

export const berlin: Scene = {
  id: 'berlin',
  plates: [CITY_PLATE.berlin],
  height: HEIGHT.berlin,
  draw(g, env) {
    const s = sheet('berlin', env)
    const at = parkLayout(env, s)
    const wall = at.park.y + at.park.h * PLATES.berlin.top
    drawArms(g, env, s, ARMS.berlin, at.seal)
    drawTrunk(g, s, 0, wall + 6, [at.seal, wall])
    drawSeal(g, s.axis, at.seal, sealRadius(env))
    const park = drawPlate(g, env, at.park)
    clearZone(g, s)
    // Under the lawn the trunk goes on.
    drawTrunk(g, s, park ? at.park.y + at.park.h * 0.95 : wall, env.h, [])
  },
  labels(env) {
    const s = sheet('berlin', env)
    return sealLabels(env, s, 'berlin', parkLayout(env, s).seal)
  },
}
