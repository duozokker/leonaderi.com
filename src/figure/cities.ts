/**
 * The three cities on the trunk. Each is a place one comes upon, a ruin more than a view: a plate that
 * dissolves into the paper, cracked and eaten like the tree, under a seal from which two boughs rise.
 */

import type { Env, Label, Scene } from '../ascii/types.ts'
import { type G, clamp, smooth } from './ink.ts'
import { circleInput, drawGreatCircle, ringSounds, toothedRing } from './now.ts'
import { HEIGHT, type Rect, type Sheet, clearZone, sheet } from './sheet.ts'
import { BOUGHS, drawBoughs, drawCrown, drawSeal, drawTrunk, ruin } from './tree.ts'

/**
 * The plates: files in public/plates, their size in pixels, and the points the drawing hangs them by
 * (as shares of their width and height).
 */
export const PLATES = {
  /** Mainz Cathedral from the market side. */
  mainz: { w: 720, h: 368, axis: 0.5, top: 0 },
  /** The Kirschgarten; the fountain's column stands on the axis. `top` is the head of the column, `basin` the rim of the basin, `foot` its foot. */
  kirschgarten: { w: 760, h: 425, axis: 0.535, top: 0.47, basin: 0.845, foot: 0.955 },
  /** The Lion Gate; the axis runs through its open middle. */
  darmstadt: { w: 800, h: 377, axis: 0.492, top: 0 },
  /** The Körnerpark; the axis runs through the middle door of the arcade. `top` is the balustrade on the wall. */
  berlin: { w: 800, h: 391, axis: 0.594, top: 0.36 },
} as const

type PlateName = keyof typeof PLATES

/** The plate each city stands on: change a name here to swap a picture. */
export const CITY_PLATE = { mainz: 'mainz', square: 'kirschgarten', darmstadt: 'darmstadt', berlin: 'berlin' } as const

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
 * (The water that lies over the whole sheet is the renderer's; where it moves, the mirror moves with it.)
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
  const middle = at.x + at.w / 2
  for (let k = 0; k * row < depth; k++) {
    const d = k * row
    const share = d / depth
    const height = (row / squeeze) * perPixel
    const sy = p.h - (d / squeeze) * perPixel - height
    if (sy < 0) break
    const stirred = env.wave ? env.wave(middle, waterline + d) * 7 : 0
    const swell = Math.sin(k * 0.47 - t * 0.7) * (1.2 + share * 6) + Math.sin(k * 0.19 + t * 0.31) * 3 * share + stirred
    // Every third strip is left pale: the mirror lies in lines, like water.
    g.globalAlpha = base * (0.62 - 0.56 * share) * (k % 3 === 2 ? 0.3 : 1)
    g.drawImage(image, 0, sy, p.w, height, at.x + swell, waterline + d, at.w, row)
  }
  g.restore()
}

/* Layouts */

type MainzLayout = { seal: number; dom: Placed; water: number; square: Placed }

/** The widest a plate may be so that neither side of it leaves the window by more than `over`. */
function fit(env: Env, s: Sheet, name: PlateName, most: number, over: number): number {
  const a = PLATES[name].axis
  return Math.min(most, (env.w - s.axis + over) / (1 - a), (s.axis + over) / a)
}

const heightOf = (name: PlateName, width: number): number => (width * PLATES[name].h) / PLATES[name].w

function mainzLayout(env: Env, s: Sheet): MainzLayout {
  if (env.narrow) {
    const w = Math.min(env.w, 760)
    // Under the crown's burst: the seal, the cathedral over its mirror, the square.
    const seal = Math.round(s.crownR * 3 + 78)
    const dom = place('mainz', s.axis, seal + 62, w * 1.1)
    const water = w * 0.24
    const square = place('kirschgarten', s.axis, dom.y + dom.h + water + 50, w * 1.14)
    return { seal, dom, water, square }
  }
  // Two stations on one trunk. Above, left of it, the cathedral over the river; below, on it, the square,
  // whose fountain the trunk runs through.
  const right = s.axis - 170
  const width = Math.min(900, right - 16)
  const dom: Placed = { name: 'mainz', x: right - width, y: 440, w: width, h: heightOf('mainz', width) }
  const across = fit(env, s, 'kirschgarten', 960, 20)
  const square = place('kirschgarten', s.axis, env.h - 96 - heightOf('kirschgarten', across), across)
  return { seal: Math.round(env.h * 0.3), dom, water: 210, square }
}

function gateLayout(env: Env, s: Sheet): { seal: number; gate: Placed } {
  if (env.narrow) return { seal: 150, gate: place('darmstadt', s.axis, 228, Math.min(env.w, 760) * 1.5) }
  // Under the text, as wide as the window lets it be.
  const width = fit(env, s, 'darmstadt', 1080, 46)
  return { seal: Math.round(env.h * 0.3), gate: place('darmstadt', s.axis, env.h - 48 - heightOf('darmstadt', width), width) }
}

function parkLayout(env: Env, s: Sheet): { seal: number; park: Placed } {
  if (env.narrow) return { seal: 150, park: place('berlin', s.axis, 222, Math.min(env.w, 760) * 1.62) }
  const width = fit(env, s, 'berlin', 1280, 30)
  // It ends where the great circle begins.
  const bottom = Math.min(env.h - 20, s.circle.y - s.circle.r + 26)
  return { seal: Math.round(env.h * 0.3), park: place('berlin', s.axis, bottom - heightOf('berlin', width), width) }
}

/* Scenes */

export const mainz: Scene = {
  id: 'mainz',
  plates: [CITY_PLATE.mainz, CITY_PLATE.square],
  fps: 10,
  height: HEIGHT.mainz,
  draw(g, env) {
    const s = sheet('mainz', env)
    const at = mainzLayout(env, s)
    const k = PLATES.kirschgarten
    const head = at.square.y + at.square.h * k.top
    const basin = at.square.y + at.square.h * k.basin
    const foot = at.square.y + at.square.h * k.foot
    // Over the square the trunk grows slim and stands in the basin as the fountain's column. Above the square
    // it runs behind the pictures, on the square in front of them.
    const slim = (y: number): number => 1 - 0.45 * smooth(head - 190, head - 30, y)
    const pins = [0, at.seal, head, basin]
    const enter = at.square.y + 12
    drawTrunk(g, s, 0, enter, pins, slim)
    drawRhine(g, env, at.dom, at.water)
    drawPlate(g, env, at.dom)
    ruin(g, s, at.dom, 3, 1)
    drawPlate(g, env, at.square)
    ruin(g, s, at.square, 5, 0.9)
    clearZone(g, s)
    drawTrunk(g, s, enter, basin, pins, slim)
    drawTrunk(g, s, foot, env.h, [foot])
    const r = sealRadius(env)
    drawBoughs(g, env, s, BOUGHS.mainz, at.seal, r)
    drawCrown(g, s, 1.15)
    drawSeal(g, s.axis, at.seal, r)
  },
  labels(env) {
    const s = sheet('mainz', env)
    return sealLabels(env, s, 'mainz', mainzLayout(env, s).seal)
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
    ruin(g, s, at.gate, 7, 0.8)
    clearZone(g, s)
    drawTrunk(g, s, 0, env.h, [at.seal])
    drawBoughs(g, env, s, BOUGHS.darmstadt, at.seal, sealRadius(env))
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
    drawTrunk(g, s, 0, wall + 6, [at.seal, wall])
    drawBoughs(g, env, s, BOUGHS.berlin, at.seal, sealRadius(env))
    drawSeal(g, s.axis, at.seal, sealRadius(env))
    const park = drawPlate(g, env, at.park)
    ruin(g, s, at.park, 9, 0.55, 1)
    clearZone(g, s)
    // The top of the great circle rises into this scene; the trunk runs into it under the park.
    const top = s.circle.y - s.circle.r
    if (s.rooted && !env.narrow) drawTrunk(g, s, park ? Math.min(top, at.park.y + at.park.h * 0.95) : wall, Math.min(env.h, top + 2), [top])
    if (top < env.h) drawGreatCircle(g, env, s, env.pointer)
  },
  labels(env) {
    const s = sheet('berlin', env)
    return sealLabels(env, s, 'berlin', parkLayout(env, s).seal)
  },
  input(event, env) {
    // The teeth at the top of the ring can be taken hold of from here as well.
    const s = sheet('berlin', env)
    if (!toothedRing.dragging && event.y < s.circle.y - s.circle.r - 20) return false
    return circleInput(event, env, s.circle, s.nowZone)
  },
  step(env) {
    return ringSounds(env)
  },
}
