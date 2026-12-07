/**
 * The geometry of the whole sheet: one axis, the crown on the edge of the night, the great circle at the
 * bottom and the trunk between them. Every scene asks here where these things are in its own coordinates,
 * so they meet exactly at the seams between the scenes. The tree itself is drawn in tree.ts.
 */

import type { Env } from '../ascii/types.ts'
import { type G, PAPER, clamp } from './ink.ts'

export type SceneId = 'sky' | 'mainz' | 'darmstadt' | 'berlin' | 'now'

/**
 * Heights of the city scenes on wide windows, in CSS pixels. They are fixed, so that a scene can tell from
 * `env.pageTop` and `env.pageHeight` alone where the crown and the great circle are.
 */
export const CITY_HEIGHT = { mainz: 1720, darmstadt: 1390, berlin: 1250 } as const

/** Heights on narrow windows as `width * a + b`, written out as CSS below. */
const NARROW_HEIGHT: Record<Exclude<SceneId, 'sky'>, readonly [number, number]> = {
  mainz: [1.36, 440],
  darmstadt: [0.71, 320],
  berlin: [0.79, 270],
  now: [1.06, 70],
}

const narrowCss = ([a, b]: readonly [number, number]): string => `calc(${Math.round(a * 100)}vw + ${b}px)`

export const HEIGHT: Record<SceneId, { wide: string; narrow: string }> = {
  sky: { wide: 'max(100svh, 720px)', narrow: 'max(86svh, 560px)' },
  mainz: { wide: `${CITY_HEIGHT.mainz}px`, narrow: narrowCss(NARROW_HEIGHT.mainz) },
  darmstadt: { wide: `${CITY_HEIGHT.darmstadt}px`, narrow: narrowCss(NARROW_HEIGHT.darmstadt) },
  berlin: { wide: `${CITY_HEIGHT.berlin}px`, narrow: narrowCss(NARROW_HEIGHT.berlin) },
  now: { wide: 'max(100svh, 860px)', narrow: narrowCss(NARROW_HEIGHT.now) },
}

export type Rect = { readonly x: number; readonly y: number; readonly w: number; readonly h: number }
export type Circle = { readonly x: number; readonly y: number; readonly r: number }

/**
 * Where the page sets its text on wide windows, measured on the page: in the cities and the sky a column at
 * the edge of the shell whose top sits at 30% of the scene's height; in `now` a wider column that stands on
 * the bottom of the box. The figure keeps these clear (in `now` the rim alone runs on behind the text).
 * `tall` is the room kept for each text, a little more than it needs today.
 */
export const TEXT = {
  /** Width of the column from the edge of the window, margin included. */
  wide: 420,
  at: 0.3,
  tall: { sky: 90, mainz: 380, darmstadt: 396, berlin: 160 },
  now: { wide: 516, tall: 700 },
} as const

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
  /** Half the width of the trunk. */
  readonly trunk: number
  /** The part of the box kept empty for the text beside the figure (wide windows only). */
  readonly zone: Rect | null
  /** The text of `now` in this scene's coordinates: only the rim may cross it. */
  readonly nowZone: Rect | null
}

const ORDER: readonly SceneId[] = ['sky', 'mainz', 'darmstadt', 'berlin', 'now']

/** Narrow compositions stop growing at this width, should they ever be shown in a wider window. */
const NARROW_MAX = 760

function cityHeight(id: SceneId, env: Env): number {
  if (id === 'sky' || id === 'now') return 0
  if (!env.narrow) return CITY_HEIGHT[id]
  const [a, b] = NARROW_HEIGHT[id]
  return env.w * a + b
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
    // Wider than the window: the rim leaves the box left and right, the vessels stay inside.
    const axis = Math.round(w / 2)
    const r = Math.min(Math.min(w, NARROW_MAX) * 0.55, (h - 54) / 2)
    return { axis, circle: { x: axis, y: h - 14 - r, r } }
  }
  // Too large for its box: the top of the rim rises into the scene above, and on the left the rim (nothing
  // else) runs on behind the text. The vessels stay clear of the text.
  const column: number = TEXT.wide
  const edge: number = TEXT.now.wide
  const fit = (w - edge - 30) / (1 + ORBIT)
  const r0 = Math.max(150, Math.min(540, (h - 22) / 1.72, fit))
  const need = edge + vesselRadius(r0) + ORBIT * r0
  // The seals must pass the text columns at both edges.
  const lo = column + 58
  const hi = w - column - 58
  const axis = Math.round(hi < lo ? w / 2 : clamp(Math.max(w * 0.6, need), lo, hi))
  // Where the window is too narrow for both, the circle leaves the axis rather than cover the text.
  const x = Math.max(axis, Math.round(need))
  const r = Math.max(120, Math.min(r0, w - 8 - x))
  return { axis, circle: { x, y: h - 22 - r, r } }
}

export function sheet(id: SceneId, env: Env): Sheet {
  const at = ORDER.indexOf(id)
  let above = 0
  let below = 0
  for (let i = 1; i < 4; i++) {
    if (i < at) above += cityHeight(ORDER[i], env)
    if (i > at) below += cityHeight(ORDER[i], env)
  }
  let nowHeight = env.h
  let nowTop = 0
  if (id !== 'now') {
    nowTop = env.h + below
    nowHeight = env.narrow
      ? env.w * NARROW_HEIGHT.now[0] + NARROW_HEIGHT.now[1]
      : env.pageHeight - env.pageTop - env.h - below
    if (!(nowHeight > 300)) nowHeight = 900
  }
  const { axis, circle: c } = frame(env, nowHeight)
  const wide = !env.narrow
  const top = Math.round(env.h * TEXT.at) - 28
  const zone: Rect | null =
    !wide || id === 'now'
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
    trunk: wide ? 11 : clamp(scale * 0.021, 6.5, 11),
    zone: id === 'now' ? nowZone : zone,
    nowZone,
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
