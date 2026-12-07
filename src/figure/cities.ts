/**
 * The three cities on the trunk. Each is a place one comes upon: a plate that dissolves into the paper,
 * beside or on the axis of the sheet, under a seal from which two arms rise.
 */

import type { Env, Label, Scene } from '../ascii/types.ts'
import { NARROW_BELOW } from '../ascii/render.ts'
import { type G, PAPER, clamp, ink } from './ink.ts'
import {
  type Arm,
  ARMS,
  type CityId,
  HEIGHT,
  type Rect,
  STRIP,
  STRIP_PICTURE,
  type Sheet,
  clearZone,
  drawArms,
  drawSeal,
  drawTrunk,
  sheet,
  pictureTop,
} from './sheet.ts'
import { LIFE_STAMPS, createSurface, drawStamp } from './stamps.ts'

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
  berlin: { w: 1100, h: 674, axis: 0.542, top: 0.02 },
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

/** Large enough for a row's mark inside its inner ring: eleven blocks, twenty-two characters across. */
const SEAL_RADIUS = 60

/**
 * What a city shows when its rows are asked: in the seal the mark of the row pointed at, in place of the two
 * letters; and over the list the tablet, which is paper until a row is first asked and then stays.
 */
type Asked = { readonly seal: ReturnType<typeof createSurface>; readonly tablet: ReturnType<typeof createSurface>; asked: boolean }

/** The rows of each city, by their keys in the page: a seal answers to its own. */
export const ROWS: Record<CityId, readonly string[]> = {
  mainz: ['ipod', 'discord', 'wallet', 'jufo'],
  darmstadt: ['tuda', 'tiktok', 'tutor', 'heraeus', 'flashgen'],
  berlin: ['tuberlin', 'artesiana', 'sachbearbeiter'],
}

const ASKED: Record<CityId, Asked> = {
  mainz: { seal: createSurface(), tablet: createSurface(), asked: false },
  darmstadt: { seal: createSurface(), tablet: createSurface(), asked: false },
  berlin: { seal: createSurface(), tablet: createSurface(), asked: false },
}

/** Moves seal and tablet towards what `env.highlight` asks for; true while either is on its way. */
function settle(id: CityId, env: Env): boolean {
  const state = ASKED[id]
  const key = env.highlight !== null && ROWS[id].includes(env.highlight) ? env.highlight : null
  if (key) state.asked = true
  state.seal.settle(env, key)
  state.tablet.settle(env, state.asked ? 'tablet' : null)
  return state.seal.busy || state.tablet.busy
}

/** Forgets what was asked: for tests. */
export function resetAsked(): void {
  for (const state of Object.values(ASKED)) {
    state.seal.reset()
    state.tablet.reset()
    state.asked = false
  }
}

/** The seal with what stands in it: its letters are lettering (see sealLabels), a mark is stamped here. */
function drawCitySeal(g: G, env: Env, s: Sheet, id: CityId, y: number): void {
  drawSeal(g, s.axis, y, SEAL_RADIUS)
  const { seal } = ASKED[id]
  const mark = seal.shown ? LIFE_STAMPS[seal.shown] : undefined
  if (mark) drawStamp(g, env, mark, s.axis, y, seal.level)
}

/** The arms of a city's seal: the one on the side of the text ends at the tablet. */
function armsOf(id: CityId, s: Sheet): readonly Arm[] {
  const p = s.plaque
  if (!p) return ARMS[id]
  const side = p.x > s.axis ? 1 : -1
  return ARMS[id].map((arm) => (arm.side === side ? { ...arm, to: { x: side > 0 ? p.x : p.x + p.w, y: p.y + p.h * 0.66 } } : arm))
}

/** How far the corners of the tablet are cut. */
/** How dark the fine rule of a tablet is: a row of it comes out as hyphens, a column as colons. */
const FINE = { across: 0.2, down: 0.15 } as const

/**
 * The tablet over a city's list: the seal unrolled. A bold rule and a fine one inside it, like the seal's two
 * rings, the corners cut. It is set on the grid of the characters, cell for cell, so its rules come out as
 * clean rows and columns; the words in it are the page's (src/gloss.ts). Paper until a row is first asked.
 */
function drawTablet(g: G, env: Env, s: Sheet, id: CityId): void {
  const p = s.plaque
  const level = ASKED[id].tablet.level
  if (!p || level <= 0) return
  const cw = env.cell
  const ch = env.cell * 2
  const x = Math.round(p.x / cw) * cw
  const y = Math.round(p.y / ch) * ch
  const cols = Math.round(p.w / cw)
  const rows = Math.round(p.h / ch)
  const cells = (c: number, r: number, across: number, down: number, tone: number): void => {
    g.fillStyle = tone > 0 ? ink(tone) : PAPER
    g.fillRect(x + c * cw, y + r * ch, across * cw, down * ch)
  }
  g.save()
  // Multiplied, not set: the renderer draws the whole scene once more, pale, as its shadow.
  g.globalAlpha *= level
  // the paper of the plate: whatever runs behind it ends at its edge
  cells(4, 0, cols - 8, rows, 0)
  cells(2, 1, cols - 4, rows - 2, 0)
  cells(0, 2, cols, rows - 4, 0)
  // the bold rule: a row high, two characters wide, a step at each corner
  for (const r of [0, rows - 1]) cells(4, r, cols - 8, 1, 1)
  for (const c of [0, cols - 2]) cells(c, 2, 2, rows - 4, 1)
  for (const r of [1, rows - 2]) for (const c of [2, cols - 4]) cells(c, r, 2, 1, 1)
  // the fine rule inside it
  for (const r of [1, rows - 2]) cells(6, r, cols - 12, 1, FINE.across)
  for (const c of [3, cols - 4]) cells(c, 3, 1, rows - 6, FINE.down)
  for (const r of [2, rows - 3]) for (const c of [4, cols - 6]) cells(c, r, 2, 1, FINE.across)
  g.restore()
}

/**
 * On a phone the tablet is the city's whole inscription: its rows are written on it. It is a fine rule above and
 * one below, with a mark at each corner, and paper between: lighter than the seal and the picture. The trunk
 * ends on it and goes on under the picture.
 */
function drawInscription(g: G, env: Env, s: Sheet): void {
  const p = s.tablet
  if (!p) return
  const cw = env.cell
  const ch = env.cell * 2
  const x = Math.round(p.x / cw) * cw
  const y = Math.round(p.y / ch) * ch
  const cols = Math.round(p.w / cw)
  const rows = Math.round(p.h / ch)
  const cells = (c: number, r: number, across: number, down: number, tone: number): void => {
    g.fillStyle = tone > 0 ? ink(tone) : PAPER
    g.fillRect(x + c * cw, y + r * ch, across * cw, down * ch)
  }
  cells(0, 0, cols, rows, 0)
  for (const r of [0, rows - 1]) {
    cells(3, r, cols - 6, 1, FINE.across)
    // the corners: a stronger mark, and a short fine stroke along the side
    for (const c of [0, cols - 3]) cells(c, r, 3, 1, CORNER.mark)
  }
  for (const c of [0, cols - 1]) {
    cells(c, 1, 1, CORNER.side, FINE.down)
    cells(c, rows - 1 - CORNER.side, 1, CORNER.side, FINE.down)
  }
}

/**
 * The head of a city on the strip: the arms, the trunk coming down through the seal, and the tablet it ends on.
 * Neither the tablet nor the picture has the trunk running through it.
 */
function drawHead(g: G, env: Env, s: Sheet, id: CityId): void {
  drawArms(g, env, s, armsOf(id, s), STRIP.seal)
  drawTrunk(g, s, 0, (s.tablet?.y ?? env.h) + 2, [STRIP.seal])
  drawCitySeal(g, env, s, id, STRIP.seal)
  drawInscription(g, env, s)
}

/** Where the ground lies in the plate of the gate, as a share of its height. */
const GATE_SILL = 0.93

/** A tablet's corner on the strip: the tone of its mark, and the rows its stroke runs along the side. */
const CORNER = { mark: 0.5, side: 4 } as const

/** Where a city's picture stands on a phone: under the tablet and its second line, whole, in the middle of the strip. */
function band(id: CityId, env: Env): { top: number; height: number } {
  return { top: pictureTop(id, env.w), height: STRIP_PICTURE[id] * env.w }
}

/** A plate as wide as the strip allows, standing on the foot of its band. */
function whole(id: CityId, env: Env, lift = 0): Placed {
  const { top, height } = band(id, env)
  const width = env.w - 2 * STRIP.margin
  const h = heightOf(id, width)
  return { name: id, x: STRIP.margin, y: Math.round(top + height - lift - h), w: width, h }
}
function sealLabels(env: Env, s: Sheet, id: 'mainz' | 'darmstadt' | 'berlin', y: number): Label[] {
  const spec = SEALS[id]
  const r = SEAL_RADIUS
  // The lettering stands on the side away from the text block.
  const side = env.narrow ? -1 : s.zone && s.zone.x > s.axis ? -1 : 1
  const x = s.axis + side * (r + 16)
  const align = side < 0 ? 'end' : 'start'
  const out: Label[] = []
  // The two letters give way to a mark.
  settle(id, env)
  if (ASKED[id].seal.shown === null) out.push({ text: spec.symbol, x: s.axis, y, align: 'middle', size: 14, spacing: 0.4 })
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
    // The seal, the tablet, then the cathedral over its mirror.
    const water = env.w * 0.2
    return { seal: STRIP.seal, dom: whole('mainz', env, water), water }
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
  if (env.narrow) return { seal: STRIP.seal, gate: whole('darmstadt', env) }
  // Under the text, as wide as the window lets it be.
  const seal = Math.round(env.h * 0.3)
  const bottom = env.h - 48
  const width = beside(s, 'darmstadt', fit(env, s, 'darmstadt', grown(env, 1080), 46), bottom)
  return { seal, gate: place('darmstadt', s.axis, bottom - heightOf('darmstadt', width), width) }
}

function parkLayout(env: Env, s: Sheet): { seal: number; park: Placed } {
  if (env.narrow) return { seal: STRIP.seal, park: whole('berlin', env) }
  const seal = Math.round(env.h * 0.3)
  const bottom = env.h - 36
  const width = beside(s, 'berlin', fit(env, s, 'berlin', grown(env, 1100), 30), bottom)
  return { seal, park: place('berlin', s.axis, bottom - heightOf('berlin', width), width) }
}

/* Scenes */

/** Where a bell press began and when the last strike was requested. */
const bell = { press: null as { x: number; y: number } | null, rang: -Infinity }
/** It rings at most once in this many milliseconds. */
const BELL_REST = 4000
const CLICK_SLOP = 6
type BellPlayer = (visible: () => boolean, watch: (cancel: () => void) => () => void) => void
let strikeBell: BellPlayer | undefined

/** The browser sound setup connects the bell at pointer release, before the next stage frame. */
export function setBellPlayer(play?: BellPlayer): void {
  strikeBell = play
}

/** Whether any of the cathedral is still inside the window when a pending strike is ready. */
function cathedralVisible(strike: Env): boolean {
  if (typeof document === 'undefined') return false
  const box = document.querySelector<HTMLElement>('[data-scene="mainz"]')
  if (!box) return false
  const bounds = box.getBoundingClientRect()
  const env = { ...strike, w: box.clientWidth, h: box.clientHeight, narrow: innerWidth < NARROW_BELOW }
  const { dom } = mainzLayout(env, sheet('mainz', env))
  const left = bounds.left + dom.x
  const top = bounds.top + dom.y
  return left < innerWidth && left + dom.w > 0 && top < innerHeight && top + dom.h > 0
}

/** Forgets the bell: for tests. */
export function resetBell(): void {
  bell.press = null
  bell.rang = -Infinity
}

/** The frames a second the river needs. */
const RIVER_FPS = 10

export const mainz: Scene & { fps: number } = {
  id: 'mainz',
  plates: [CITY_PLATE.mainz],
  // Raised while a mark or the tablet surfaces.
  fps: RIVER_FPS,
  height: HEIGHT.mainz,
  draw(g, env) {
    const s = sheet('mainz', env)
    const at = mainzLayout(env, s)
    settle('mainz', env)
    if (env.narrow) {
      drawHead(g, env, s, 'mainz')
      drawRhine(g, env, at.dom, at.water)
      drawPlate(g, env, at.dom)
      // under the river the trunk goes on
      drawTrunk(g, s, at.dom.y + at.dom.h + at.water + 8, env.h, [])
      return
    }
    drawRhine(g, env, at.dom, at.water)
    drawPlate(g, env, at.dom)
    clearZone(g, s)
    drawArms(g, env, s, armsOf('mainz', s), at.seal)
    drawTrunk(g, s, 0, env.h, [at.seal])
    drawCitySeal(g, env, s, 'mainz', at.seal)
    drawTablet(g, env, s, 'mainz')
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
    const from = bell.press
    const moved = from && Math.hypot(event.x - from.x, event.y - from.y) > CLICK_SLOP
    if (event.type === 'move') {
      if (moved) bell.press = null
      return false
    }
    bell.press = null
    if (event.type !== 'up' || !from || moved) return false
    const selection = typeof document === 'undefined' ? null : document.getSelection()
    if (selection && !selection.isCollapsed) return false
    const { dom } = mainzLayout(env, sheet('mainz', env))
    if (event.x < dom.x || event.x > dom.x + dom.w || event.y < dom.y || event.y > dom.y + dom.h) return false
    const time = event.time ?? env.second * 1000
    if (time - bell.rang < BELL_REST) return false
    bell.rang = time
    const visible = (): boolean => cathedralVisible(env)
    strikeBell?.(visible, (cancel) => {
      const check = (): void => {
        if (!visible()) cancel()
      }
      window.addEventListener('scroll', check, { passive: true })
      window.addEventListener('resize', check)
      return () => {
        window.removeEventListener('scroll', check)
        window.removeEventListener('resize', check)
      }
    })
    return true
  },
  step(env) {
    mainz.fps = settle('mainz', env) ? 30 : RIVER_FPS
  },
}

export const darmstadt: Scene & { fps: number } = {
  id: 'darmstadt',
  plates: [CITY_PLATE.darmstadt],
  // Raised while a mark or the tablet surfaces; otherwise the scene stands.
  fps: 0,
  height: HEIGHT.darmstadt,
  draw(g, env) {
    const s = sheet('darmstadt', env)
    const at = gateLayout(env, s)
    settle('darmstadt', env)
    if (env.narrow) {
      drawHead(g, env, s, 'darmstadt')
      // the gate stands across the way; the trunk goes on from its sill
      const gate = drawPlate(g, env, at.gate)
      drawTrunk(g, s, gate ? at.gate.y + at.gate.h * GATE_SILL : (s.tablet?.y ?? 0), env.h, [])
      return
    }
    drawPlate(g, env, at.gate)
    clearZone(g, s)
    drawArms(g, env, s, armsOf('darmstadt', s), at.seal)
    drawTrunk(g, s, 0, env.h, [at.seal])
    drawCitySeal(g, env, s, 'darmstadt', at.seal)
    drawTablet(g, env, s, 'darmstadt')
  },
  step(env) {
    darmstadt.fps = settle('darmstadt', env) ? 30 : 0
  },
  labels(env) {
    const s = sheet('darmstadt', env)
    return sealLabels(env, s, 'darmstadt', gateLayout(env, s).seal)
  },
}

export const berlin: Scene & { fps: number } = {
  id: 'berlin',
  plates: [CITY_PLATE.berlin],
  fps: 0,
  height: HEIGHT.berlin,
  draw(g, env) {
    const s = sheet('berlin', env)
    const at = parkLayout(env, s)
    const wall = at.park.y + at.park.h * PLATES.berlin.top
    settle('berlin', env)
    if (env.narrow) {
      drawHead(g, env, s, 'berlin')
      const park = drawPlate(g, env, at.park)
      drawTrunk(g, s, park ? at.park.y + at.park.h * 0.95 : (s.tablet?.y ?? 0), env.h, [])
      return
    }
    drawArms(g, env, s, armsOf('berlin', s), at.seal)
    drawTrunk(g, s, 0, wall + 6, [at.seal, wall])
    drawCitySeal(g, env, s, 'berlin', at.seal)
    const park = drawPlate(g, env, at.park)
    clearZone(g, s)
    // Under the lawn the trunk goes on.
    drawTrunk(g, s, park ? at.park.y + at.park.h * 0.95 : wall, env.h, [])
    drawTablet(g, env, s, 'berlin')
  },
  step(env) {
    berlin.fps = settle('berlin', env) ? 30 : 0
  },
  labels(env) {
    const s = sheet('berlin', env)
    return sealLabels(env, s, 'berlin', parkLayout(env, s).seal)
  },
}
