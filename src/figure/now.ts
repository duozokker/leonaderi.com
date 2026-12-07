/**
 * The great circle: a sign first, an instrument on a second look.
 * A bold double rim, nine vessels on a ring, three faint triangles between them, a centre.
 * The rim carries a year scale and a ring of sixty teeth that steps once a second; the centre is a gnomon
 * whose shadow points away from the real sun. When a product is pointed at, its mark rises in the middle.
 */

import type { CircuitLayer, CircuitNode } from '../circuit/layer.ts'
import type { Env, Label, PointerInput, Scene } from '../ascii/types.ts'
import { type G, PAPER, TAU, clamp, disc, ink, line, mod, ring } from './ink.ts'
import { type Circle, HEIGHT, ORBIT, type Rect, type Sheet, drawTrunk, openRing, sheet, vesselRadius } from './sheet.ts'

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
}

/* Geometry */

type Parts = {
  c: Circle
  /** Widths of the two rim rings, and the radius of the inner one. */
  rimOuter: number
  rimInner: number
  inner: number
  /** The teeth stand inward from the inner ring: where they begin, how long they are, how wide. */
  toothFrom: number
  toothLong: number
  toothShort: number
  toothWidth: number
  /** The ring the vessels sit on, and their radius. */
  orbit: number
  vessel: number
  centre: number
}

function parts(c: Circle, narrow: boolean): Parts {
  const r = c.r
  const rimOuter = Math.max(5, r * 0.021)
  const band = Math.max(15, r * 0.054)
  const rimInner = Math.max(3, r * 0.0085)
  const inner = r - band
  return {
    c,
    rimOuter,
    rimInner,
    inner,
    toothFrom: inner - rimInner / 2,
    toothLong: Math.max(11, r * 0.082),
    toothShort: Math.max(5, r * 0.03),
    toothWidth: Math.max(3.6, r * 0.026),
    orbit: r * (narrow ? 0.6 : ORBIT),
    vessel: vesselRadius(r),
    centre: clamp(r * 0.085, 17, 46),
  }
}

function vesselAt(p: Parts, i: number): { x: number; y: number } {
  const a = (i / 9) * TAU - TAU / 4
  return { x: p.c.x + Math.cos(a) * p.orbit, y: p.c.y + Math.sin(a) * p.orbit }
}

/** The disc inside the ring of vessels that nothing but the triangles, the centre and a product's mark ever touches. */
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

/* The mark in the middle */

/** The plate of a product's mark: a small rough stamp, `MARK_BLOCKS` blocks across. */
const markPlate = (symbol: string): string => `mark-${symbol.toLowerCase()}`

export const MARK_PLATES: readonly string[] = SYMBOLS.map(markPlate)

/** A stamp is this many blocks across; a block is two characters wide and one high. */
export const MARK_BLOCKS = 16
/** Seconds a mark takes to surface, and to sink again. */
const RISE = 0.2
const SINK = 0.14

/** The mark on show, how far it has surfaced (0 to 1), and whether it is still on its way. */
const stage = { shown: null as string | null, level: 0, at: 0, busy: false }

/** Moves the mark towards what `env.highlight` asks for. Safe to call more than once for the same moment. */
function settle(env: Env): void {
  const want = env.highlight !== null && (SYMBOLS as readonly string[]).includes(env.highlight) ? env.highlight : null
  if (env.still) {
    // No motion: the mark is there, or it is not.
    stage.shown = want
    stage.level = want ? 1 : 0
    stage.busy = false
    return
  }
  const dt = stage.busy ? clamp(env.t - stage.at, 0, 0.1) : 0
  stage.at = env.t
  if (stage.shown === want && want !== null) stage.level = Math.min(1, stage.level + dt / RISE)
  else {
    // Another mark, or none: the one on show sinks first.
    stage.level = Math.max(0, stage.level - dt / SINK)
    if (stage.level === 0) stage.shown = want
  }
  stage.busy = stage.shown !== want || stage.level !== (want ? 1 : 0)
}

/** Forgets the mark: for tests. */
export function resetMark(): void {
  stage.shown = null
  stage.level = 0
  stage.busy = false
}

/** The square a mark is stamped into: on the grid of the characters, so its blocks stay whole. */
function markSquare(env: Env, p: Parts): { x: number; y: number; side: number } {
  const block = env.cell * 2
  const side = MARK_BLOCKS * block
  return { x: Math.round((p.c.x - side / 2) / block) * block, y: Math.round((p.c.y - side / 2) / block) * block, side }
}

function drawMark(g: G, env: Env, p: Parts, symbol: string, level: number): void {
  const image = env.plates[markPlate(symbol)]
  if (!image) return
  const at = markSquare(env, p)
  g.save()
  // Multiplied, not set: the renderer draws the whole scene once more, pale, as its shadow.
  g.globalAlpha *= level
  // Block by block: a stamp, not a picture.
  g.imageSmoothingEnabled = false
  g.drawImage(image, at.x, at.y, at.side, at.side)
  g.restore()
}

/* Drawing */

/** The quarters of the year scale carry numerals between the two rings. */
function yearMarks(p: Parts): { year: number; angle: number; radius: number }[] {
  const radius = (p.c.r + p.inner) / 2
  return [3, 6, 9].map((k) => ({ year: SCALE_FROM + k, angle: (k / SCALE_YEARS) * TAU - TAU / 4, radius }))
}

const within = (z: Rect | null, x: number, y: number, pad = 0): boolean =>
  z !== null && x > z.x - pad && x < z.x + z.w + pad && y > z.y - pad && y < z.y + z.h + pad

/**
 * Draws the great circle of the sheet `s` (in the coordinates of whatever scene is drawing it: the top of
 * the rim reaches into the scene above `now`).
 */
export function drawGreatCircle(g: G, env: Env, s: Sheet): void {
  const p = parts(s.circle, env.narrow)
  const { x, y, r } = p.c
  const turn = turnAt(env.second)
  const rootDepth = p.rimOuter + 2

  g.lineCap = 'butt'
  // The double rim, opened at the top where the trunk runs into it.
  ring(g, x, y, r, p.rimOuter)
  if (s.rooted && !env.narrow) openRing(g, s, y - r - rootDepth / 2, rootDepth)
  ring(g, x, y, p.inner, p.rimInner)

  // The year scale: a stud for each year between the two rings; the quarters carry numerals instead.
  const mid = (r - p.rimOuter / 2 + p.inner + p.rimInner / 2) / 2
  const depth = r - p.rimOuter / 2 - (p.inner + p.rimInner / 2)
  for (let k = 1; k < SCALE_YEARS; k++) {
    if (k % 3 === 0 && !env.narrow) continue
    const a = (k / SCALE_YEARS) * TAU - TAU / 4
    ring(g, x, y, mid, depth, 1, a - 3.2 / r, a + 3.2 / r)
  }
  // Today on the scale: a block that fills the band.
  const today = scaleAngle(env.date)
  ring(g, x, y, mid, depth, 1, today - 11 / r, today + 11 / r)

  // Sixty teeth, inward from the inner ring: blunt wedges, long or short.
  g.beginPath()
  for (let i = 0; i < 60; i++) {
    // Folded into one turn: the count of seconds is a needlessly large angle.
    const a = (mod(i + turn, 60) / 60) * TAU - TAU / 4
    const cos = Math.cos(a)
    const sin = Math.sin(a)
    const to = p.toothFrom - (TEETH[i] ? p.toothLong : p.toothShort)
    const w0 = p.toothWidth / 2
    const w1 = w0 * 0.62
    g.moveTo(x + cos * p.toothFrom - sin * w0, y + sin * p.toothFrom + cos * w0)
    g.lineTo(x + cos * to - sin * w1, y + sin * to + cos * w1)
    g.lineTo(x + cos * to + sin * w1, y + sin * to - cos * w1)
    g.lineTo(x + cos * p.toothFrom + sin * w0, y + sin * p.toothFrom - cos * w0)
    g.closePath()
  }
  g.fillStyle = ink(1)
  g.fill()

  // The ring the vessels sit on.
  ring(g, x, y, p.orbit, Math.max(3.2, r * 0.0095))

  // Three triangles between the vessels, faint: whatever is wired across the circle must win against them.
  g.lineCap = 'butt'
  for (let t = 0; t < 3; t++) {
    const strong = env.highlight !== null && SYMBOLS.indexOf(env.highlight as (typeof SYMBOLS)[number]) % 3 === t
    for (let k = 0; k < 3; k++) {
      const a = vesselAt(p, t + k * 3)
      const b = vesselAt(p, t + ((k + 1) % 3) * 3)
      line(g, a.x, a.y, b.x, b.y, 3, strong ? 0.56 : t === 0 ? 0.36 : 0.28)
    }
  }

  // The centre: a ring and the gnomon. While a product's mark stands there, they step back for it.
  const calm = stage.shown && env.plates[markPlate(stage.shown)] ? 1 - stage.level : 1
  if (calm < 1) {
    const at = markSquare(env, p)
    g.fillStyle = PAPER
    g.fillRect(at.x - 6, at.y - 6, at.side + 12, at.side + 12)
  }
  if (calm > 0.02) {
    disc(g, x, y, p.centre + p.rimInner, PAPER)
    ring(g, x, y, p.centre, Math.max(3.4, r * 0.01), calm)
    // The gnomon's shadow: one wedge away from the sun, long when the sun is low.
    const gnomon = Math.max(4.5, r * 0.017)
    if (!env.night && env.sun.el > 0.03) {
      const a = env.sun.az + Math.PI / 2
      const reach = clamp((r * 0.085) / Math.tan(env.sun.el), p.centre * 1.9, p.orbit - p.vessel - r * 0.06)
      const cos = Math.cos(a)
      const sin = Math.sin(a)
      const w0 = gnomon * 0.95
      const w1 = Math.max(1.6, r * 0.005)
      g.beginPath()
      g.moveTo(x - sin * w0, y + cos * w0)
      g.lineTo(x + cos * reach - sin * w1, y + sin * reach + cos * w1)
      g.lineTo(x + cos * reach + sin * w1, y + sin * reach - cos * w1)
      g.lineTo(x + sin * w0, y - cos * w0)
      g.closePath()
      g.fillStyle = ink(0.62 * calm)
      g.fill()
    }
    disc(g, x, y, gnomon, ink(calm))
  }
  if (calm < 1 && stage.shown) drawMark(g, env, p, stage.shown, stage.level)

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
  }
}

/* Input: the ring is the only thing in the circle that can be dragged. */

function overTeeth(p: Parts, px: number, py: number): boolean {
  const far = Math.hypot(px - p.c.x, py - p.c.y)
  return far < p.c.r + 14 && far > p.toothFrom - p.toothLong - 16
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
    // Nothing in the circle follows the pointer: without a hold on the ring a move is not ours.
    if (!drag) return false
    let d = angle - drag.angle
    while (d > Math.PI) d -= TAU
    while (d < -Math.PI) d += TAU
    // The ring may be wound round and round: add up the small turns of the pointer.
    drag.angle = angle
    drag.turned += d
    const target = Math.round((drag.turned / TAU) * 60)
    if (target === drag.moved) return true
    const step = target > drag.moved ? 1 : -1
    for (let at = drag.moved; at !== target; at += step) toothedRing.onCrank?.(step)
    drag.moved = target
    state.stand = drag.from + target
    return true
  }
  // Up: let go. A ring that was moved runs the other way from now on (not when the browser took the gesture away).
  const drag = state.drag
  if (!drag) return false
  state.drag = null
  if (drag.moved !== 0 && event.type === 'up') state.dir = state.dir === 1 ? -1 : 1
  if (!state.held) state.offset = state.stand - state.dir * env.second
  return true
}

/* The hidden circuit: wires between the vessels, drawn and kept by src/circuit. It lives in the great circle. */

/** What plays the circuit's sounds: `playCircuitSounds` of src/circuit/sound.ts, never the stage's `play`. */
type CircuitVoice = (names: readonly string[], awake: boolean) => unknown

let layer: CircuitLayer | null = null
let voice: CircuitVoice | null = null
let wired = false
/** The circuit's ticks the ring has already followed, and the moment the circuit was last touched. */
const follow = { ticks: 0, stirred: -Infinity, pressed: false }

/**
 * The circuit exists in a browser only, and is fetched when the great circle is first drawn there: stills and
 * tests draw the circle without it, unless one is given.
 */
function circuit(): CircuitLayer | null {
  if (!wired) {
    wired = true
    if (typeof window !== 'undefined') {
      void import('../circuit/index.ts').then(
        (m) => useCircuit(m.createCircuit(), m.playCircuitSounds),
        () => undefined,
      )
    }
  }
  return layer
}

/** Puts a circuit into the great circle (or takes it out with null): for tests. */
export function useCircuit(next: CircuitLayer | null, sounds: CircuitVoice | null = null): void {
  wired = true
  layer = next
  voice = next ? sounds : null
  follow.ticks = next ? next.ticks : 0
  follow.stirred = -Infinity
  follow.pressed = false
  // A tooth dragged by hand is a tick of the circuit; the ring has moved already, so it is not followed again.
  toothedRing.onCrank = next
    ? (step) => {
        next.ringStep(step)
        follow.ticks = next.ticks
      }
    : null
  if (!next) toothedRing.release()
}

/** The ten points of the circuit in the `now` box: the centre, then the nine vessels. */
function circuitNodes(env: Env): CircuitNode[] {
  return nowNodes(env).map((node) => ({ ...node, symbol: node.symbol ?? '' }))
}

/**
 * One frame of the circuit. While wires run, the ring leaves the seconds and steps a tooth with every tick.
 * The circuit is not told where the pointer hovers: nothing on the sheet follows the pointer.
 */
function stepCircuit(env: Env): boolean {
  const c = circuit()
  if (!c) return false
  const names = c.step({ ...env, pointer: null }, circuitNodes(env))
  voice?.(names, c.awake)
  if (c.awake && !env.still) {
    toothedRing.hold()
    if (c.ticks > follow.ticks) toothedRing.advance(c.ticks - follow.ticks)
  } else toothedRing.release()
  follow.ticks = c.ticks
  // Running wires, a thread in the hand, and the moment after a touch all need more than a frame a second.
  return !env.still && (c.awake || c.dragging || env.t - follow.stirred < 0.6)
}

/* The scene */

/** Width of a letter of instrument lettering at 9px with the default spacing. */
const LETTER = 9 * 0.6 + 1.4

export const now: Scene & { fps: number } = {
  id: 'now',
  plates: MARK_PLATES,
  // Raised while a mark surfaces or sinks, so that it does so smoothly; otherwise the scene steps with the seconds.
  fps: 0,
  height: HEIGHT.now,
  draw(g, env) {
    const s = sheet('now', env)
    state.second = env.second
    settle(env)
    const top = s.circle.y - s.circle.r
    if (s.rooted && top > 0) drawTrunk(g, s, 0, top + 2, [top])
    drawGreatCircle(g, env, s)
    circuit()?.draw(g, env, circuitNodes(env))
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
    const c = circuit()
    if (c) {
      // The circuit first: it takes a gesture only when it began on a vessel and has proved itself.
      const nodes = circuitNodes(env)
      if (event.type === 'down') follow.pressed = nodes.some((n) => Math.hypot(event.x - n.x, event.y - n.y) <= Math.max(n.r, 12) + 12)
      if (follow.pressed) follow.stirred = env.t
      if (c.input(event, env, nodes)) return true
      // A press on a vessel that was not a drag: drawn again when it is let go, without taking the gesture.
      if (event.type === 'up' && follow.pressed) {
        follow.pressed = false
        return true
      }
    }
    return circleInput(event, env, s.circle, s.nowZone)
  },
  step(env) {
    state.second = env.second
    settle(env)
    const lively = stepCircuit(env)
    now.fps = stage.busy || lively ? 30 : 0
  },
}
