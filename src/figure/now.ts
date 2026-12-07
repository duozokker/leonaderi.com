/**
 * The great circle: a sign first, an instrument on a second look.
 * A bold double rim, nine vessels on a ring, three faint triangles between them, a centre.
 * Between the two rings of the rim sixty teeth step round, one a second; under the rim stand three years of
 * a scale on which one turn is twelve years, with a mark at today. The centre is a gnomon whose shadow
 * points away from the real sun.
 */

import type { Env, Label, PointerInput, Scene } from '../ascii/types.ts'
import { type G, PAPER, TAU, clamp, disc, ink, line, mod, ring } from './ink.ts'
import { type Circle, HEIGHT, ORBIT, type Rect, type Sheet, sheet, vesselRadius } from './sheet.ts'
import { drawTrunk } from './tree.ts'

/** The nine products, clockwise from the top. The order is part of the contract with the circuit. */
export const SYMBOLS = ['Sb', 'Ar', 'A2', 'Md', 'Tr', 'Pb', 'Ba', 'Ks', 'Sv'] as const

/** Sixty teeth, long or short: seven letters in eight bits each, and four marks. */
export const TEETH: readonly number[] = [...'LEONADR']
  .flatMap((letter) => letter.charCodeAt(0).toString(2).padStart(8, '0').split('').map(Number))
  .concat([1, 1, 0, 1])

/** The year at the top of the scale; one turn is twelve years. */
const SCALE_FROM = 2016
const SCALE_YEARS = 12

export type FigureNode = { readonly symbol: string | null; readonly x: number; readonly y: number; readonly r: number }

/* The toothed ring */

/** A drag of the ring: where the pointer last was (as an angle), how far it has turned in all, the tooth it began at and the teeth moved. */
type Drag = { angle: number; turned: number; from: number; moved: number }

const state = {
  /** With the clock running, the ring stands at `offset + dir * second`. */
  offset: 0,
  dir: 1 as 1 | -1,
  drag: null as Drag | null,
  /** Where the ring stands while it is dragged or held. */
  stand: 0,
  held: false,
  second: 0,
  sounds: [] as string[],
  /** The vessel the pointer is near, for redrawing when that changes. */
  near: -1,
}

/**
 * The toothed ring, for whoever wants to listen to it or drive it (the hidden circuit).
 * `onCrank` is called once for every tooth the visitor drags the ring: +1 clockwise, -1 anticlockwise.
 * `hold()` takes the ring off the clock: it then stands still until `advance` moves it, by whole teeth, in
 * the direction it runs. `release()` gives it back to the seconds without a jump.
 */
export const toothedRing = {
  onCrank: null as ((step: 1 | -1) => void) | null,
  get direction(): 1 | -1 {
    return state.dir
  },
  get held(): boolean {
    return state.held
  },
  get dragging(): boolean {
    return state.drag !== null
  },
  /** The tooth at the top, 0 to 59. */
  position(second = state.second): number {
    return mod(turnAt(second), 60)
  },
  hold(): void {
    if (state.held) return
    state.stand = turnAt(state.second)
    state.held = true
  },
  advance(teeth = 1): void {
    if (state.held) state.stand += state.dir * teeth
    else state.offset += state.dir * teeth
  },
  release(): void {
    if (!state.held) return
    state.held = false
    state.offset = state.stand - state.dir * state.second
  },
}

function turnAt(second: number): number {
  return state.drag || state.held ? state.stand : state.offset + state.dir * second
}

/** Forgets every gesture: for tests. */
export function resetRing(): void {
  state.offset = 0
  state.dir = 1
  state.drag = null
  state.held = false
  state.stand = 0
  state.sounds = []
  state.near = -1
}

/* Geometry */

type Parts = {
  c: Circle
  /** Widths of the two rings of the rim, and the radius of the inner one. */
  rimOuter: number
  rimInner: number
  inner: number
  /** The band between the two rings, where the teeth stand: its inner and outer radius. */
  bandFrom: number
  bandTo: number
  /** Width of a tooth along the rim. */
  tooth: number
  /** The ring the vessels sit on, and their radius. */
  orbit: number
  vessel: number
  centre: number
}

function parts(c: Circle, narrow: boolean): Parts {
  const r = c.r
  const rimOuter = Math.max(5, r * 0.021)
  const rimInner = Math.max(3.6, r * 0.012)
  const inner = r - Math.max(16, r * 0.064)
  return {
    c,
    rimOuter,
    rimInner,
    inner,
    bandFrom: inner + rimInner / 2,
    bandTo: r - rimOuter / 2,
    tooth: Math.max(4.2, r * 0.024),
    orbit: r * (narrow ? 0.6 : ORBIT),
    vessel: vesselRadius(r),
    centre: clamp(r * 0.085, 17, 46),
  }
}

function vesselAt(p: Parts, i: number): { x: number; y: number } {
  const a = (i / 9) * TAU - TAU / 4
  return { x: p.c.x + Math.cos(a) * p.orbit, y: p.c.y + Math.sin(a) * p.orbit }
}

/**
 * The middle of the circle can be given to something else (the mark of the product being pointed at): while
 * `taken` is true the triangles, the centre ring and the gnomon are not drawn, and the disc `nowClear`
 * returns is empty paper.
 */
export const centreStage = { taken: false }

/** The disc inside the ring of vessels that nothing but the triangles and the centre ever touches. */
export function nowClear(env: Env): { x: number; y: number; r: number } {
  const p = parts(sheet('now', env).circle, env.narrow)
  return { x: p.c.x, y: p.c.y, r: p.orbit - p.vessel - Math.max(8, p.c.r * 0.02) }
}

/**
 * The centre (index 0) and the nine vessels (1 to 9, clockwise from the top at 40 degree steps), in the
 * coordinates of the `now` scene.
 */
export function nowNodes(env: Env): FigureNode[] {
  const p = parts(sheet('now', env).circle, env.narrow)
  const out: FigureNode[] = [{ symbol: null, x: p.c.x, y: p.c.y, r: p.centre }]
  for (let i = 0; i < 9; i++) out.push({ symbol: SYMBOLS[i], ...vesselAt(p, i), r: p.vessel })
  return out
}

/** Where on the year scale a date falls, as an angle (0 = east, clockwise). */
function scaleAngle(date: Date): number {
  const year = date.getUTCFullYear()
  const start = Date.UTC(year, 0, 1)
  const part = (date.getTime() - start) / (Date.UTC(year + 1, 0, 1) - start)
  return (mod(year + part - SCALE_FROM, SCALE_YEARS) / SCALE_YEARS) * TAU - TAU / 4
}

/* Drawing */

/** The years set under the rim, as steps of the scale, and where their numerals stand. */
function yearMarks(p: Parts): { year: number; angle: number; radius: number }[] {
  const radius = p.inner - p.rimInner / 2 - 13
  return [3, 6, 9].map((k) => ({ year: SCALE_FROM + k, angle: (k / SCALE_YEARS) * TAU - TAU / 4, radius }))
}

const within = (z: Rect | null, x: number, y: number, pad = 0): boolean =>
  z !== null && x > z.x - pad && x < z.x + z.w + pad && y > z.y - pad && y < z.y + z.h + pad

/**
 * Draws the great circle of the sheet `s` (in the coordinates of whatever scene is drawing it: the top of
 * the rim reaches into the scene above `now`). `pointer` is in the same coordinates.
 */
export function drawGreatCircle(g: G, env: Env, s: Sheet, pointer: { x: number; y: number } | null): void {
  const p = parts(s.circle, env.narrow)
  const { x, y, r } = p.c
  const turn = turnAt(env.second)
  const quiet = s.nowZone

  g.lineCap = 'butt'
  // The double rim. The trunk runs into the top of it.
  ring(g, x, y, r, p.rimOuter)
  ring(g, x, y, p.inner, p.rimInner)

  // Behind the text only the two rings run on.
  g.save()
  if (quiet) {
    g.beginPath()
    g.rect(x - r - 40, y - r - 40, r * 2 + 80, r * 2 + 80)
    g.rect(quiet.x, quiet.y, quiet.w, quiet.h)
    g.clip('evenodd')
  }
  // Sixty teeth between the rings: a long one bridges the band, a short one stands on the inner ring.
  const depth = p.bandTo - p.bandFrom
  const half = p.tooth / 2
  for (const long of [1, 0]) {
    const length = long ? depth + 1 : depth * 0.4
    const mid = p.bandFrom + length / 2 - 0.5
    g.beginPath()
    for (let i = 0; i < 60; i++) {
      if (TEETH[i] !== long) continue
      // Folded into one turn: the count of seconds is far too large an angle for an arc.
      const a = (mod(i + turn, 60) / 60) * TAU - TAU / 4
      g.moveTo(x + Math.cos(a - half / mid) * mid, y + Math.sin(a - half / mid) * mid)
      g.arc(x, y, mid, a - half / mid, a + half / mid)
    }
    g.lineWidth = length
    g.strokeStyle = ink(1)
    g.stroke()
  }
  // Today on the scale: a wedge under the rim that points at it.
  const today = scaleAngle(env.date)
  const tip = p.inner - p.rimInner / 2 - 3
  const base = tip - Math.max(13, r * 0.034)
  const spread = Math.max(6, r * 0.015) / base
  g.beginPath()
  g.moveTo(x + Math.cos(today) * tip, y + Math.sin(today) * tip)
  g.lineTo(x + Math.cos(today - spread) * base, y + Math.sin(today - spread) * base)
  g.lineTo(x + Math.cos(today + spread) * base, y + Math.sin(today + spread) * base)
  g.closePath()
  g.fillStyle = ink(1)
  g.fill()
  g.restore()
  if (quiet) {
    // And there they stand back, so that the text over them stays easy to read.
    g.fillStyle = 'rgba(255,255,255,0.5)'
    g.fillRect(quiet.x, quiet.y, quiet.w, quiet.h)
  }

  // The ring the vessels sit on.
  ring(g, x, y, p.orbit, Math.max(3.2, r * 0.0095))

  // Three triangles between the vessels, faint: whatever is wired across the circle must win against them.
  // (Not on a phone: there the circle is small, and the wires need the room. And not while the middle is taken.)
  const taken = centreStage.taken
  for (let t = 0; t < (env.narrow || taken ? 0 : 3); t++) {
    const strong = env.highlight !== null && SYMBOLS.indexOf(env.highlight as (typeof SYMBOLS)[number]) % 3 === t
    for (let k = 0; k < 3; k++) {
      const a = vesselAt(p, t + k * 3)
      const b = vesselAt(p, t + ((k + 1) % 3) * 3)
      line(g, a.x, a.y, b.x, b.y, 3, strong ? 0.56 : t === 0 ? 0.36 : 0.28)
    }
  }

  if (!taken) {
    // The centre: a ring with a point in it, and outside the ring the shadow of the gnomon, a blade that
    // points away from the sun and grows long when the sun is low.
    const ringWidth = Math.max(3.4, r * 0.01)
    disc(g, x, y, p.centre + ringWidth, PAPER)
    if (!env.night && env.sun.el > 0.03) {
      const a = env.sun.az + Math.PI / 2
      const from = p.centre + ringWidth / 2
      const to = clamp(from + (r * 0.07) / Math.tan(env.sun.el), from + p.centre * 0.9, p.orbit - p.vessel - r * 0.06)
      const cos = Math.cos(a)
      const sin = Math.sin(a)
      const w0 = Math.max(4.5, r * 0.014)
      const w1 = Math.max(1.6, r * 0.004)
      g.beginPath()
      g.moveTo(x + cos * from - sin * w0, y + sin * from + cos * w0)
      g.lineTo(x + cos * to - sin * w1, y + sin * to + cos * w1)
      g.lineTo(x + cos * to + sin * w1, y + sin * to - cos * w1)
      g.lineTo(x + cos * from + sin * w0, y + sin * from - cos * w0)
      g.closePath()
      g.fillStyle = ink(0.78)
      g.fill()
    }
    ring(g, x, y, p.centre, ringWidth)
    disc(g, x, y, Math.max(4.5, r * 0.017), ink(1))
  }

  // The vessels: clear inside, for a label and for whatever the circuit draws around it.
  const width = Math.max(3, r * 0.008)
  for (let i = 0; i < 9; i++) {
    const v = vesselAt(p, i)
    const marked = env.highlight === SYMBOLS[i]
    disc(g, v.x, v.y, p.vessel + width / 2, PAPER)
    ring(g, v.x, v.y, marked ? p.vessel + width * 0.6 : p.vessel, marked ? width * 2.2 : width)
    if (marked) {
      // A short mark out towards the rim.
      const a = (i / 9) * TAU - TAU / 4
      const from = p.orbit + p.vessel + width * 3
      line(g, x + Math.cos(a) * from, y + Math.sin(a) * from, x + Math.cos(a) * (from + r * 0.05), y + Math.sin(a) * (from + r * 0.05), width * 1.6)
    }
    // Near the pointer a vessel leans towards it: two arcs on that side.
    if (pointer) {
      const dx = pointer.x - v.x
      const dy = pointer.y - v.y
      const far = Math.hypot(dx, dy)
      const range = p.vessel * 4.2
      if (far < range && far > p.vessel) {
        const a = Math.atan2(dy, dx)
        const pull = 1 - far / range
        ring(g, v.x, v.y, p.vessel + width * 2.6, width, 0.9, a - 0.2 - pull * 0.75, a + 0.2 + pull * 0.75)
        if (pull > 0.45) ring(g, v.x, v.y, p.vessel + width * 5, width, 0.7, a - pull * 0.5, a + pull * 0.5)
      }
    }
  }
}

/* Input: the ring is the only thing in the circle that can be dragged. */

function overTeeth(p: Parts, px: number, py: number): boolean {
  const far = Math.hypot(px - p.c.x, py - p.c.y)
  return far < p.c.r + 14 && far > p.inner - 14
}

/** Pointer input for the circle `c`, in the coordinates `c` is given in. */
export function circleInput(event: PointerInput, env: Env, c: Circle, quiet: Rect | null = null): boolean {
  const p = parts(c, env.narrow)
  state.second = env.second
  const angle = Math.atan2(event.y - c.y, event.x - c.x)
  if (event.type === 'down') {
    // Not where the text lies over the rim: there a press belongs to the text.
    if (!overTeeth(p, event.x, event.y) || within(quiet, event.x, event.y)) return false
    state.stand = turnAt(env.second)
    state.drag = { angle, turned: 0, from: state.stand, moved: 0 }
    return true
  }
  if (event.type === 'move') {
    const drag = state.drag
    if (!drag) {
      // Not a gesture of ours, but the vessels answer to the pointer: redraw when it comes near one.
      let near = -1
      for (let i = 0; i < 9; i++) {
        const v = vesselAt(p, i)
        if (Math.hypot(event.x - v.x, event.y - v.y) < p.vessel * 4.2) near = i
      }
      const changed = near !== state.near || near >= 0
      state.near = near
      return changed
    }
    let d = angle - drag.angle
    while (d > Math.PI) d -= TAU
    while (d < -Math.PI) d += TAU
    // The ring may be wound round and round: add up the small turns of the pointer.
    drag.angle = angle
    drag.turned += d
    const target = Math.round((drag.turned / TAU) * 60)
    if (target === drag.moved) return true
    const step = target > drag.moved ? 1 : -1
    for (let at = drag.moved; at !== target; at += step) {
      state.sounds.push(`tick_${mod(drag.from + at, 3) + 1}`)
      toothedRing.onCrank?.(step)
    }
    drag.moved = target
    state.stand = drag.from + target
    return true
  }
  // Up: let go. A ring that was moved runs the other way from now on.
  const drag = state.drag
  if (!drag) return false
  state.drag = null
  if (drag.moved !== 0) {
    state.dir = state.dir === 1 ? -1 : 1
    state.sounds.push('clack')
  }
  if (!state.held) state.offset = state.stand - state.dir * env.second
  return true
}

/** Sounds the ring has made since the last call. */
export function ringSounds(env: Env): string[] {
  state.second = env.second
  if (state.sounds.length === 0) return []
  const out = state.sounds
  state.sounds = []
  return out
}

/* The scene */

/** Width of a letter of instrument lettering at 9px with the default spacing. */
const LETTER = 9 * 0.6 + 1.4

export const now: Scene = {
  id: 'now',
  height: HEIGHT.now,
  draw(g, env) {
    const s = sheet('now', env)
    state.second = env.second
    const top = s.circle.y - s.circle.r
    if (s.rooted && top > 0) drawTrunk(g, s, 0, top + 2, [top])
    drawGreatCircle(g, env, s, env.pointer)
  },
  labels(env) {
    const s = sheet('now', env)
    const p = parts(s.circle, env.narrow)
    const out: Label[] = []
    for (let i = 0; i < 9; i++) {
      const v = vesselAt(p, i)
      out.push({ text: SYMBOLS[i], x: v.x, y: v.y, align: 'middle', size: p.vessel < 20 ? 10 : 12, spacing: 0.4, symbol: SYMBOLS[i] })
    }
    if (!env.narrow) {
      // The quarters of the year scale, where the box shows them and the text does not lie.
      for (const mark of yearMarks(p)) {
        const mx = s.circle.x + Math.cos(mark.angle) * mark.radius
        const my = s.circle.y + Math.sin(mark.angle) * mark.radius
        if (within(s.nowZone, mx, my, 24) || my < 12 || my > env.h - 8 || mx > env.w - 12) continue
        const text = String(mark.year)
        out.push({ text, arc: { cx: s.circle.x, cy: s.circle.y, r: mark.radius, from: mark.angle - (text.length * LETTER - 1.4) / 2 / mark.radius } })
      }
    }
    return out
  },
  input(event, env) {
    const s = sheet('now', env)
    return circleInput(event, env, s.circle, s.nowZone)
  },
  step(env) {
    return ringSounds(env)
  },
}
