/**
 * The geometry of the whole sheet: one axis, the crown on the edge of the night, the great circle at the
 * bottom, and between them the trunk, a long way of empty paper with three cities on it. Every scene asks
 * here where these things are in its own coordinates, so they meet exactly at the seams between the scenes.
 */

import type { Env } from '../ascii/types.ts'
import { type G, PAPER, TAU, clamp, hash, ink, ring, smooth } from './ink.ts'

export type CityId = 'mainz' | 'darmstadt' | 'berlin'
/** The stretches of empty paper, named after what they lead down to. */
export type WayId = 'way-mainz' | 'way-darmstadt' | 'way-berlin' | 'way-now'
export type SceneId = 'sky' | CityId | WayId | 'now'

/** The scenes from the top of the page to its foot. */
export const ORDER: readonly SceneId[] = ['sky', 'way-mainz', 'mainz', 'way-darmstadt', 'darmstadt', 'way-berlin', 'berlin', 'way-now', 'now']

/**
 * Heights of the scenes between the sky and `now` on wide windows, in CSS pixels. They are fixed, so that a
 * scene can tell from `env.pageTop` and `env.pageHeight` alone where the crown and the great circle are.
 * The ways are long on purpose: more than three windows of paper with nothing on it but the trunk.
 */
export const CITY_HEIGHT = { mainz: 1160, darmstadt: 1890, berlin: 1630 } as const
export const WAY_HEIGHT = 2800

const isWay = (id: SceneId): id is WayId => id.startsWith('way-')
const isCity = (id: SceneId): id is CityId => id === 'mainz' || id === 'darmstadt' || id === 'berlin'

/**
 * The phone sheet is one strip: the trunk down its middle and everything hung on it, one thing under the
 * other. A city is a seal, then a tablet with the city's rows written on it, then the lines kept for the second
 * line of the row last asked, then its picture. All of it is measured in the strip's width, so the composition
 * is the same on every phone; the page sets its type by the same numbers (style.css, the block for phones).
 */
export const STRIP = {
  /** The strip stops growing here; a wider window shows it in its middle. */
  max: 460,
  /** A tablet stands this far in from the edges of the strip, and its words this far in from its own edge. */
  margin: 9,
  inset: 20,
  /** Characters of the page's type across a tablet, and the height of a line in sizes of that type. */
  columns: 38,
  leading: 1.6,
  /** In a city: the middle of the seal, the top of the tablet, the tablet's padding above and below its words. */
  seal: 96,
  tablet: 186,
  pad: 18,
  /** Under the tablet: paper, then the lines kept for a second line (STRIP_SLOT), then paper, then the picture. */
  after: 10,
  gap: 10,
  /** The trunk under the picture. */
  tail: 40,
  /** The length of a way: a little less than a window, so an arm or the next city is nearly always in sight. */
  way: 720,
  /** An arm's length in shares of the strip's width per unit of its reach, and the paper it leaves at the edge. */
  arm: 1.15,
  clear: 22,
} as const

/** On the phone each city's rows and the lines they break into at the tablet's width (tested against the page). */
export const STRIP_ROWS: Record<CityId, { readonly rows: number; readonly lines: number }> = {
  mainz: { rows: 4, lines: 9 },
  darmstadt: { rows: 5, lines: 12 },
  berlin: { rows: 3, lines: 4 },
}

/** The room a city's picture gets under its tablet, as a share of the strip's width. */
export const STRIP_PICTURE: Record<CityId, number> = { mainz: 0.72, darmstadt: 0.475, berlin: 0.615 }

/** The size of the page's type on a strip `w` wide, and the height of its lines. */
export function stripType(w: number): { size: number; line: number } {
  // half a character to spare, so a line that is exactly full still fits in a font a hair wider
  const size = (Math.min(w, STRIP.max) - 2 * (STRIP.margin + STRIP.inset)) / ((STRIP.columns + 0.5) * 0.6)
  return { size, line: size * STRIP.leading }
}

/**
 * The lines kept free under each tablet for the second line of the row last asked: as many as the longest
 * second line of that city needs (tested against the page). Paper, so at rest it is the space before the picture.
 */
export const STRIP_SLOT: Record<CityId, number> = { mainz: 3, darmstadt: 3, berlin: 2 }

/** The tablet of `id` on a strip `w` wide: the rows, a third of a line between them. */
export function tabletRect(id: CityId, w: number): Rect {
  const { line } = stripType(w)
  const { rows, lines } = STRIP_ROWS[id]
  return { x: STRIP.margin, y: STRIP.tablet, w: w - 2 * STRIP.margin, h: 2 * STRIP.pad + (lines + (rows - 1) / 3) * line }
}

/** Where a city's picture begins on a strip `w` wide: under the tablet and the lines kept for a second line. */
export function pictureTop(id: CityId, w: number): number {
  const t = tabletRect(id, w)
  return t.y + t.h + STRIP.after + STRIP_SLOT[id] * stripType(w).line + STRIP.gap
}

/** Heights on narrow windows as a function of the strip's width; each is a straight line. */
const NARROW_HEIGHT: Record<Exclude<SceneId, 'sky'>, (w: number) => number> = {
  'way-mainz': () => STRIP.way,
  mainz: (w) => cityHeight('mainz', w),
  'way-darmstadt': () => STRIP.way,
  darmstadt: (w) => cityHeight('darmstadt', w),
  'way-berlin': () => STRIP.way,
  berlin: (w) => cityHeight('berlin', w),
  'way-now': () => STRIP.way,
  now: (w) => w * 1.06 + 70,
}

function cityHeight(id: CityId, w: number): number {
  return pictureTop(id, w) + STRIP_PICTURE[id] * w + STRIP.tail
}

/** A height that is a straight line in the strip's width, as CSS. */
function narrowCss(height: (w: number) => number): string {
  const b = height(0)
  const a = (height(100) - b) / 100
  const px = `${Math.round(b * 100) / 100}px`
  return Math.abs(a) < 1e-9 ? px : `calc(min(100vw, ${STRIP.max}px) * ${Math.round(a * 1e5) / 1e5} + ${px})`
}

export const HEIGHT = Object.fromEntries(
  ORDER.map((id) => [
    id,
    id === 'sky'
      ? // on the strip a whole number of the sky's rows (ten pixels each), so its lower edge cuts no row in half
        { wide: 'max(100svh, 720px)', narrow: 'round(down, max(86svh, 560px), 10px)' }
      : id === 'now'
        ? { wide: 'max(100svh, 860px)', narrow: narrowCss(NARROW_HEIGHT.now) }
        : { wide: `${isWay(id) ? WAY_HEIGHT : CITY_HEIGHT[id]}px`, narrow: narrowCss(NARROW_HEIGHT[id]) },
  ]),
) as Record<SceneId, { wide: string; narrow: string }>

export type Rect = { readonly x: number; readonly y: number; readonly w: number; readonly h: number }
export type Circle = { readonly x: number; readonly y: number; readonly r: number }

/**
 * Where the page sets its text on wide windows, measured on the page: in the cities and the sky a column at
 * the edge of the shell whose top sits at 30% of the scene's height; in `now` a wider column that stands on
 * the bottom of the box. The figure keeps the columns of the cities clear; in `now` the rim runs on behind
 * the text, paler. `tall` is the room kept for each text: its reserved height and a little more.
 */
export const TEXT = {
  /** Width of the column from the edge of the window, margin included. */
  wide: 420,
  at: 0.3,
  /**
   * How far down a block may reach: with every second line showing, as it stands without scripts (576, 728 and
   * 376 pixels), and a line to spare.
   */
  tall: { sky: 90, mainz: 600, darmstadt: 752, berlin: 400 },
  now: { wide: 516, tall: 790 },
} as const

/** The column of a city's text as the page sets it: 40 characters wide, this far in from the edge of the window. */
export const COLUMN = { edge: 24, wide: 360 } as const

/**
 * The tablet of a city: an inscribed plate over the list, where the second line of a row is written when the
 * row is asked. It is as wide as the column, three lines high, and stands this far above the heading. The
 * page sets the words (style.css, .plaque: the same numbers); the scene draws the frame.
 */
export const PLAQUE = { tall: 114, gap: 30 } as const

/** Where the tablet of `id` stands in a box `w` wide and `h` high (wide windows). */
export function plaqueRect(id: CityId, w: number, h: number): Rect {
  const x = id === 'darmstadt' ? COLUMN.edge : w - COLUMN.edge - COLUMN.wide
  return { x, y: Math.round(h * TEXT.at) - PLAQUE.gap - PLAQUE.tall, w: COLUMN.wide, h: PLAQUE.tall }
}

export type Sheet = {
  readonly id: SceneId
  /** The x of the axis: trunk and crown, and the centre of the great circle wherever the window allows it. */
  readonly axis: number
  /** The centre of the crown in this scene's coordinates, and the radius of its seal. */
  readonly crownY: number
  readonly crownR: number
  /** The great circle in this scene's coordinates. */
  readonly circle: Circle
  /** True when the circle's centre lies on the axis, so the trunk runs into the top of its rim. */
  readonly rooted: boolean
  /** Half the width of the trunk and the width of its two contours. */
  readonly trunk: number
  readonly contour: number
  /** The part of the box kept empty for the text beside the figure (wide windows only). */
  readonly zone: Rect | null
  /** The text of `now` in this scene's coordinates: only the rim may cross it. */
  readonly nowZone: Rect | null
  /** The tablet over a city's list (wide windows only). */
  readonly plaque: Rect | null
  /** The tablet a city's rows are written on (phones only). */
  readonly tablet: Rect | null
}

/** Narrow compositions stop growing at this width, should they ever be shown in a wider window. */
const NARROW_MAX = STRIP.max

/** The height of a scene between the sky and `now`. */
function between(id: SceneId, env: Env): number {
  if (id === 'sky' || id === 'now') return 0
  if (!env.narrow) return isWay(id) ? WAY_HEIGHT : CITY_HEIGHT[id]
  return NARROW_HEIGHT[id](env.w)
}

/** Radius of a vessel on a great circle of radius `r`. */
export function vesselRadius(r: number): number {
  return clamp(r * 0.056, 15, 28)
}

/** The vessels sit on a ring at this share of the radius. */
export const ORBIT = 0.63

/**
 * The axis and the great circle for a window `w` wide whose `now` box is `h` high (the circle's y is inside
 * that box).
 */
function frame(env: Env, h: number): { axis: number; circle: Circle } {
  const w = env.w
  if (env.narrow) {
    // Leave room for the stroke at both sides of the rim.
    const axis = Math.round(w / 2)
    const r = Math.min(Math.min(w, NARROW_MAX) / 2 - 5, (h - 54) / 2)
    return { axis, circle: { x: axis, y: h - 14 - r, r } }
  }
  // Too large for its box: the top of the rim rises into the scene above, and on the left the rim (nothing
  // else) runs on behind the text. The vessels stay clear of the text.
  const column: number = TEXT.wide
  const edge: number = TEXT.now.wide
  const fit = (w - edge - 30) / (1 + ORBIT)
  // The seals must pass the text columns at both edges.
  const lo = column + 58
  const hi = w - column - 58
  // On a large window the circle grows with it. On a small one it shrinks a little before it would leave the
  // trunk: the largest radius whose vessels still pass the text with the centre on the axis.
  const onAxis = (hi - edge) / (ORBIT + 0.056)
  const r0 = Math.min(860, (h - 22) / 1.72, fit, onAxis >= 380 ? onAxis : Infinity)
  const need = edge + vesselRadius(r0) + ORBIT * r0
  const axis = Math.round(hi < lo ? w / 2 : clamp(Math.max(w * 0.6, need), lo, hi))
  // Where the window is too narrow for both, the circle leaves the axis rather than cover the text.
  const x = Math.max(axis, Math.round(need))
  const r = Math.min(r0, (w - 5 - x) / 1.011)
  return { axis, circle: { x, y: h - 22 - r, r } }
}

export function sheet(id: SceneId, env: Env): Sheet {
  const at = ORDER.indexOf(id)
  let above = 0
  let below = 0
  for (let i = 1; i < ORDER.length - 1; i++) {
    if (i < at) above += between(ORDER[i], env)
    if (i > at) below += between(ORDER[i], env)
  }
  let nowHeight = env.h
  let nowTop = 0
  if (id !== 'now') {
    nowTop = env.h + below
    nowHeight = env.narrow ? NARROW_HEIGHT.now(env.w) : env.pageHeight - env.pageTop - env.h - below
    if (!(nowHeight > 300)) nowHeight = 900
  }
  const { axis, circle: c } = frame(env, nowHeight)
  const wide = !env.narrow
  const top = Math.round(env.h * TEXT.at) - 28
  const zone: Rect | null =
    !wide || id === 'now' || isWay(id)
      ? null
      : id === 'berlin' || id === 'mainz'
        ? { x: env.w - TEXT.wide, y: top, w: TEXT.wide, h: TEXT.tall[id] + 28 }
        : { x: 0, y: top, w: TEXT.wide, h: TEXT.tall[id] + 28 }
  const nowZone: Rect | null = wide ? { x: 0, y: nowTop + nowHeight - TEXT.now.tall, w: TEXT.now.wide, h: TEXT.now.tall } : null
  const scale = Math.min(env.w, NARROW_MAX)
  return {
    id,
    axis,
    crownY: id === 'sky' ? env.h : -above,
    crownR: wide ? 62 : clamp(scale * 0.1, 34, 62),
    circle: { x: c.x, y: nowTop + c.y, r: c.r },
    rooted: Math.abs(c.x - axis) < 1,
    trunk: wide ? 12 : clamp(scale * 0.022, 7, 12),
    contour: wide ? 4.6 : clamp(scale * 0.009, 3.2, 4.6),
    zone: id === 'now' ? nowZone : zone,
    nowZone,
    plaque: wide && isCity(id) ? plaqueRect(id, env.w, env.h) : null,
    tablet: !wide && isCity(id) ? tabletRect(id, env.w) : null,
  }
}

/**
 * Makes sure of the room kept for the text: whatever a picture let into it is taken back to paper, softly at
 * the edges. Normally nothing is there and this changes nothing; it guards windows no layout foresaw.
 */
export function clearZone(g: G, s: Sheet, feather = 30): void {
  const z = s.zone
  if (!z || s.id === 'now' || s.id === 'sky') return
  const left = z.x <= 0
  // The column itself, out to the edge of the window.
  g.fillStyle = PAPER
  g.fillRect(left ? -20 : z.x, z.y, z.w + 20, z.h)
  const fade = (x0: number, y0: number, x1: number, y1: number, x: number, y: number, w: number, h: number): void => {
    const gradient = g.createLinearGradient(x0, y0, x1, y1)
    gradient.addColorStop(0, 'rgba(255,255,255,1)')
    gradient.addColorStop(1, 'rgba(255,255,255,0)')
    g.fillStyle = gradient
    g.fillRect(x, y, w, h)
  }
  const x = left ? -20 : z.x
  fade(0, z.y, 0, z.y - feather, x, z.y - feather, z.w + 20, feather)
  fade(0, z.y + z.h, 0, z.y + z.h + feather, x, z.y + z.h, z.w + 20, feather)
  if (left) fade(z.x + z.w, 0, z.x + z.w + feather, 0, z.x + z.w, z.y, feather, z.h)
  else fade(z.x, 0, z.x - feather, 0, z.x - feather, z.y, feather, z.h)
}

/* The rays */

type Ray = { readonly phi: number; readonly dashes: readonly (readonly [number, number])[] }

function dashes(seed: number, from: number, to: number, long: readonly [number, number], gap: readonly [number, number]): [number, number][] {
  const out: [number, number][] = []
  let r = from
  for (let i = 0; r < to && i < 200; i++) {
    const length = long[0] + (long[1] - long[0]) * hash(seed, i * 2)
    out.push([r, Math.min(to, r + length)])
    r += length + gap[0] + (gap[1] - gap[0]) * hash(seed, i * 2 + 1)
  }
  return out
}

/** The crown's rays: angles from straight down in degrees, and how far each reaches. Few, on purpose; then the paper is empty. */
const FAN: readonly (readonly [degrees: number, reach: number])[] = [
  [14, 1300],
  [24, 760],
  [37, 980],
  [52, 560],
  [70, 680],
]

let rayKey = -1
let rayCache: Ray[] = []

/** The rays, as angles from straight down (positive to the right) and stretches of distance from the crown. */
function rays(spread: number): Ray[] {
  if (spread === rayKey) return rayCache
  const out: Ray[] = []
  const start = 268 * spread
  for (const side of [-1, 1]) {
    for (const [i, [degrees, reach]] of FAN.entries()) {
      const seed = i * 2 + (side > 0 ? 1 : 0) + 100
      out.push({ phi: (side * degrees * Math.PI) / 180, dashes: dashes(seed, start + 60 * hash(seed, 5), reach * (0.5 + 0.5 * spread), [190, 620], [26, 64]) })
    }
  }
  rayKey = spread
  rayCache = out
  return out
}

/** Draws the part of the crown's rays that crosses this scene. */
export function drawRays(g: G, env: Env, s: Sheet): void {
  g.lineCap = 'butt'
  g.beginPath()
  for (const ray of rays(env.narrow ? clamp(env.w / 700, 0.5, 1) : 1)) {
    const sin = Math.sin(ray.phi)
    const cos = Math.cos(ray.phi)
    for (const [a, b] of ray.dashes) {
      const y1 = s.crownY + cos * a
      const y2 = s.crownY + cos * b
      if (Math.max(y1, y2) < -4 || Math.min(y1, y2) > env.h + 4) continue
      g.moveTo(s.axis + sin * a, y1)
      g.lineTo(s.axis + sin * b, y2)
    }
  }
  g.lineWidth = 2.8
  g.strokeStyle = ink(0.42)
  g.stroke()
}

/**
 * Directions of the rays that rise into the night: the fan below the edge, mirrored upwards. The sky sets
 * them as lines of words. Angles from straight down, so these lie beyond a quarter turn.
 */
export function risingRays(): number[] {
  const out: number[] = []
  for (const side of [-1, 1]) for (const [degrees] of FAN) out.push(side * (Math.PI - (degrees * Math.PI) / 180))
  return out
}

/* The trunk */

/** How far the trunk leans off the axis at distance `u` below the crown, before pinning. */
function lean(u: number): number {
  return Math.sin(u / 173 + 1.3) * 0.6 + Math.sin(u / 67 + 0.4) * 0.4
}

function breath(u: number): number {
  return 1 + 0.17 * Math.sin(u / 97 + 2.1) + 0.09 * Math.sin(u / 37 + 0.7)
}

export type TrunkEnd = 'open' | 'point'

/**
 * The trunk between `y0` and `y1` (scene coordinates): two bold contours with paper between them, never quite
 * straight. `pins` are heights where it must sit exactly on the axis (seals, the crown, the root).
 */
export function drawTrunk(g: G, s: Sheet, y0: number, y1: number, pins: readonly number[] = [], ends: readonly [TrunkEnd, TrunkEnd] = ['open', 'open']): void {
  if (y1 - y0 < 4) return
  const sway = s.trunk * 0.42
  const step = 9
  const n = Math.max(2, Math.ceil((y1 - y0) / step))
  const left: number[] = []
  const right: number[] = []
  const ys: number[] = []
  for (let i = 0; i <= n; i++) {
    const y = y0 + ((y1 - y0) * i) / n
    const u = y - s.crownY
    let free = 1
    for (const p of pins) free = Math.min(free, smooth(10, 120, Math.abs(y - p)))
    let half = s.trunk * (1 + (breath(u) - 1) * free)
    if (ends[0] === 'point') half *= smooth(0, 150, y - y0)
    if (ends[1] === 'point') half *= smooth(0, 150, y1 - y)
    const x = s.axis + lean(u) * sway * free
    ys.push(y)
    left.push(x - half)
    right.push(x + half)
  }
  // Paper between the contours, so that nothing drawn before shows through the trunk.
  g.beginPath()
  g.moveTo(left[0], ys[0])
  for (let i = 1; i <= n; i++) g.lineTo(left[i], ys[i])
  for (let i = n; i >= 0; i--) g.lineTo(right[i], ys[i])
  g.closePath()
  g.fillStyle = PAPER
  g.fill()
  g.lineJoin = 'round'
  g.lineCap = 'butt'
  g.lineWidth = s.contour
  g.strokeStyle = ink(1)
  for (const side of [left, right]) {
    g.beginPath()
    g.moveTo(side[0], ys[0])
    for (let i = 1; i <= n; i++) g.lineTo(side[i], ys[i])
    g.stroke()
  }
}

/* The arms */

export type Arm = {
  readonly side: -1 | 1
  /** Degrees above the horizontal, and length as a share of the window's width. */
  readonly rise: number
  readonly reach: number
  /** Instead of both: the point the arm ends at. */
  readonly to?: { readonly x: number; readonly y: number }
}

/** The two arms at each seal. The pairs are not quite symmetrical, and no two seals alike. */
export const ARMS: Record<CityId, readonly Arm[]> = {
  mainz: [
    { side: -1, rise: 19, reach: 0.4 },
    { side: 1, rise: 27, reach: 0.25 },
  ],
  darmstadt: [
    { side: -1, rise: 40, reach: 0.36 },
    { side: 1, rise: 35, reach: 0.32 },
  ],
  berlin: [
    { side: -1, rise: 30, reach: 0.33 },
    { side: 1, rise: 23, reach: 0.27 },
  ],
}

/**
 * On the long ways the trunk puts out an arm or two now and then, so that something comes into view on the
 * way, about once a window: at these shares of a way's height.
 */
export const CHECKPOINTS: Record<WayId, readonly { readonly at: number; readonly arms: readonly Arm[] }[]> = {
  'way-mainz': [
    { at: 0.5, arms: [{ side: -1, rise: 34, reach: 0.3 }, { side: 1, rise: 26, reach: 0.22 }] },
    { at: 0.76, arms: [{ side: 1, rise: 38, reach: 0.3 }] },
  ],
  'way-darmstadt': [
    { at: 0.33, arms: [{ side: -1, rise: 30, reach: 0.28 }] },
    { at: 0.67, arms: [{ side: -1, rise: 40, reach: 0.24 }, { side: 1, rise: 31, reach: 0.34 }] },
  ],
  'way-berlin': [
    { at: 0.3, arms: [{ side: 1, rise: 25, reach: 0.34 }] },
    { at: 0.64, arms: [{ side: -1, rise: 36, reach: 0.28 }] },
  ],
  'way-now': [
    { at: 0.3, arms: [{ side: -1, rise: 26, reach: 0.34 }, { side: 1, rise: 35, reach: 0.3 }] },
    { at: 0.62, arms: [{ side: 1, rise: 33, reach: 0.24 }] },
  ],
}

const ARM_STEPS = 24

/**
 * The arms that leave the trunk at height `y` (draw them before the trunk and the seal): each one stroke, made
 * in one movement, in the trunk's own two lines, which run together into a point.
 */
export function drawArms(g: G, env: Env, s: Sheet, arms: readonly Arm[], y: number): void {
  g.lineJoin = 'round'
  g.lineCap = 'round'
  for (const arm of arms) {
    const a = arm.to ? Math.atan2(y - arm.to.y, Math.abs(arm.to.x - s.axis)) : (arm.rise * Math.PI) / 180
    const dx = arm.side * Math.cos(a)
    const dy = -Math.sin(a)
    // As long as it is meant to be, but inside the box.
    const room = (arm.side < 0 ? s.axis : env.w - s.axis) - (env.narrow ? STRIP.clear : 10)
    // On the strip an arm ends on the paper, well before the edge: an arm that runs out of the sheet reads as cut off.
    const meant = env.narrow ? arm.reach * STRIP.arm * Math.min(env.w, STRIP.max) : arm.reach * Math.max(env.w, 900)
    const length = arm.to
      ? Math.hypot(arm.to.x - s.axis, arm.to.y - y)
      : Math.max(60, Math.min(meant, room / Math.cos(a), (y - 10) / Math.sin(a)))
    // The hand does not draw a ruled line: the stroke bows a little, upwards.
    const bow = length * 0.03
    const xs: number[] = []
    const ys: number[] = []
    const half: number[] = []
    for (let i = 0; i <= ARM_STEPS; i++) {
      const u = i / ARM_STEPS
      const off = Math.sin(u * Math.PI) * bow
      xs.push(s.axis + dx * u * length + arm.side * Math.sin(a) * -off)
      ys.push(y + dy * u * length - Math.cos(a) * off)
      half.push(s.trunk * 0.66 * Math.pow(1 - u, 0.8))
    }
    const edge = (i: number, side: number): [number, number] => [xs[i] - dy * half[i] * side, ys[i] + dx * half[i] * side]
    // Paper between the two lines, so that nothing drawn before shows through the arm.
    g.beginPath()
    g.moveTo(...edge(0, 1))
    for (let i = 1; i <= ARM_STEPS; i++) g.lineTo(...edge(i, 1))
    for (let i = ARM_STEPS; i >= 0; i--) g.lineTo(...edge(i, -1))
    g.closePath()
    g.fillStyle = PAPER
    g.fill()
    g.lineWidth = s.contour * 0.86
    g.strokeStyle = ink(1)
    for (const side of [1, -1]) {
      g.beginPath()
      g.moveTo(...edge(0, side))
      for (let i = 1; i <= ARM_STEPS; i++) g.lineTo(...edge(i, side))
      g.stroke()
    }
  }
}

/** A seal on the trunk: a double ring with a clear middle for its symbol. */
export function drawSeal(g: G, x: number, y: number, r: number): void {
  g.beginPath()
  g.arc(x, y, r + 1, 0, TAU)
  g.fillStyle = PAPER
  g.fill()
  // The inner ring keeps close to the outer one: the middle is room for two letters, or for a mark.
  ring(g, x, y, r, Math.max(3.4, r * 0.1))
  ring(g, x, y, r - Math.max(7, r * 0.16), Math.max(2.4, r * 0.05))
}

/** Lengths of the crown's spikes, as shares of the longest: no two neighbours alike. */
const SPIKES = [1, 0.36, 0.62, 0.3, 0.8, 0.34, 0.55, 0.4, 0.92, 0.3, 0.6, 0.38]
const SPIKE_COUNT = 24

/**
 * The crown: a seal with a burst of spikes. Both halves are drawn; the scene's box cuts it at the edge of
 * the night, so the sky shows the upper half and the scene below it the lower one. `fat` widens the spikes
 * for the sky, whose characters are larger.
 */
export function drawCrown(g: G, s: Sheet, fat = 1): void {
  const { axis: x, crownY: y, crownR: r } = s
  g.fillStyle = ink(1)
  g.beginPath()
  for (let i = 0; i < SPIKE_COUNT; i++) {
    // The spike that would point straight down is the trunk.
    if (i === 0) continue
    const a = (i / SPIKE_COUNT) * TAU + TAU / 4
    const length = r * (0.7 + 2.5 * SPIKES[(i * 5) % SPIKES.length] * (0.86 + 0.28 * hash(i, 9)))
    const half = r * 0.11 * fat
    const tip = r * 0.026 * fat
    const cos = Math.cos(a)
    const sin = Math.sin(a)
    const base = r * 1.22
    g.moveTo(x + cos * base - sin * half, y + sin * base + cos * half)
    g.lineTo(x + cos * (base + length) - sin * tip, y + sin * (base + length) + cos * tip)
    g.lineTo(x + cos * (base + length) + sin * tip, y + sin * (base + length) - cos * tip)
    g.lineTo(x + cos * base + sin * half, y + sin * base - cos * half)
    g.closePath()
  }
  g.fill()
  g.beginPath()
  g.arc(x, y, r * 1.08, 0, TAU)
  g.fillStyle = PAPER
  g.fill()
  ring(g, x, y, r, r * 0.1 * Math.sqrt(fat))
  ring(g, x, y, r * 0.72, Math.max(2.8, r * 0.05) * fat)
  g.beginPath()
  g.arc(x, y, r * 0.26, 0, TAU)
  g.fillStyle = ink(1)
  g.fill()
}

/** Opens a ring where the trunk meets it, so the paper inside the trunk runs on into the ring's band. */
export function openRing(g: G, s: Sheet, y: number, depth: number): void {
  const half = s.trunk - s.contour / 2
  g.fillStyle = PAPER
  g.fillRect(s.axis - half, Math.min(y, y + depth), half * 2, Math.abs(depth))
}
