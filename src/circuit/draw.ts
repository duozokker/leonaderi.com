/**
 * How the circuit is engraved: black ink on white in CSS pixels, into the same tone canvas as the figure, so the
 * renderer turns it into characters like everything else. Strokes are never thinner than 3 px.
 */
import { at, awakeMask, bit, delay, elementOf, type Circuit, type Element, type Vessel, type Wire } from './logic.ts'

export type CircuitNode = { readonly symbol: string; readonly x: number; readonly y: number; readonly r: number }
export type Pt = { readonly x: number; readonly y: number }

const TAU = Math.PI * 2
const ink = (a: number): string => `rgba(0,0,0,${a})`

/** Sizes in CSS px. */
export const INK = {
  dormant: 0.34,
  wire: 5,
  burning: 6.5,
  barb: 4,
  bead: 10,
  ray: 4,
  sign: 3.5,
  thread: 5.5,
}

/**
 * How much room there is: 1 when neighbouring vessels stand about 200 px apart (a wide window), down to 0.5 on a
 * phone. Bands, rays, gaps and signs shrink with it; stroke widths do not.
 */
let K = 1

export function fit(nodes: readonly CircuitNode[]): number {
  if (nodes.length < 3) return K
  const spacing = Math.hypot(nodes[1].x - nodes[2].x, nodes[1].y - nodes[2].y)
  K = Math.min(1, Math.max(0.5, spacing / 200))
  return K
}

/** The band a burning vessel fills: a clear core (the label) and a ring of ink around it. */
export function bandOf(n: CircuitNode, centre: boolean): { inner: number; outer: number } {
  const inner = Math.max(15, n.r + (centre ? 2 : 0))
  return { inner, outer: inner + (centre ? 8 : 11) * K }
}

/** How far wires and threads stay off a vessel's band. */
const clearOf = (n: CircuitNode, centre: boolean): number => bandOf(n, centre).outer + 8 * K

/** Where a wire starts and ends: off the vessels' bands, in its own lane when the reverse wire exists too. */
export function wireEnds(w: Wire, nodes: readonly CircuitNode[], reverse: boolean): { p: Pt; q: Pt } | null {
  fit(nodes)
  const a = nodes[w.a]
  const b = nodes[w.b]
  const dx = b.x - a.x
  const dy = b.y - a.y
  const len = Math.hypot(dx, dy)
  const ra = clearOf(a, w.a === 0)
  const rb = clearOf(b, false)
  if (len < ra + rb + 8) return null
  const ux = dx / len
  const uy = dy / len
  // the right-hand side of the direction of travel (y runs down), so a -> b and b -> a take opposite lanes
  const off = reverse ? 5 : 0
  const ox = -uy * off
  const oy = ux * off
  return { p: { x: a.x + ux * ra + ox, y: a.y + uy * ra + oy }, q: { x: b.x - ux * rb + ox, y: b.y - uy * rb + oy } }
}

const lerp = (p: Pt, q: Pt, u: number): Pt => ({ x: p.x + (q.x - p.x) * u, y: p.y + (q.y - p.y) * u })

function line(g: CanvasRenderingContext2D, p: Pt, q: Pt, width: number, alpha: number, colour = 'ink'): void {
  g.beginPath()
  g.moveTo(p.x, p.y)
  g.lineTo(q.x, q.y)
  g.lineWidth = width
  g.strokeStyle = colour === 'paper' ? `rgba(255,255,255,${alpha})` : ink(alpha)
  g.stroke()
}

/** Where two segments cross (strictly inside both), as fractions along each. */
function crossing(p1: Pt, q1: Pt, p2: Pt, q2: Pt): { u: number; v: number; sin: number } | null {
  const rx = q1.x - p1.x
  const ry = q1.y - p1.y
  const sx = q2.x - p2.x
  const sy = q2.y - p2.y
  const den = rx * sy - ry * sx
  if (Math.abs(den) < 1e-6) return null
  const u = ((p2.x - p1.x) * sy - (p2.y - p1.y) * sx) / den
  const v = ((p2.x - p1.x) * ry - (p2.y - p1.y) * rx) / den
  if (u <= 0.02 || u >= 0.98 || v <= 0.02 || v >= 0.98) return null
  return { u, v, sin: Math.abs(den) / (Math.hypot(rx, ry) * Math.hypot(sx, sy)) }
}

/**
 * Which value of the source shows at a place along a wire: 0 is the source's current state, j is j ticks ago.
 * `p` (0..1) is how far this tick's move has run; at p = 1 segment i of d shows the state i ticks ago.
 */
export function ageAt(u: number, d: number, p: number): number {
  return Math.max(0, Math.min(d, Math.floor(u * d - p) + 1))
}

export type WireLook = {
  readonly wire: Wire
  readonly ends: { p: Pt; q: Pt }
  /** Pieces of the wire that burn, as [from, to] fractions. */
  readonly burning: ReadonlyArray<readonly [number, number]>
  /** Fronts on their way, as fractions. */
  readonly beads: readonly number[]
  /** Whether the end of the wire (by the barb) burns. */
  readonly endBurns: boolean
}

/** The look of one wire at a moment: pieces that burn and fronts on their way. Pure, for tests and drawing. */
export function wireLook(c: Circuit, w: Wire, ends: { p: Pt; q: Pt }, p: number, moving: boolean): WireLook {
  const d = delay(w)
  const val = (age: number): number => bit(at(c, age + 1), w.a)
  const burning: Array<[number, number]> = []
  // boundaries between ages fall at (k + p) / d
  let from = 0
  let age = 0
  const cuts: number[] = []
  for (let k = 0; k < d; k++) cuts.push((k + p) / d)
  cuts.push(1)
  for (const cut of cuts) {
    const to = Math.min(1, cut)
    if (to > from && val(age)) {
      const last = burning[burning.length - 1]
      if (last && Math.abs(last[1] - from) < 1e-9) last[1] = to
      else burning.push([from, to])
    }
    from = Math.max(from, to)
    age++
    if (from >= 1) break
  }
  const beads: number[] = []
  if (moving) {
    // a front that rose j ticks ago sits at (j + p) / d
    for (let j = 0; j < d; j++) {
      if (val(j) && !val(j + 1)) {
        const u = (j + p) / d
        if (u > 0.001 && u < 0.999) beads.push(u)
      }
    }
  }
  return { wire: w, ends, burning, beads, endBurns: val(ageAt(0.999, d, p)) === 1 }
}

export type ThreadView = {
  readonly from: Vessel
  readonly tip: Pt
  readonly snap: Vessel | null
  /** 0..1: 1 is a whole thread, less is a thread falling back to its vessel. */
  readonly reach: number
}

export type View = {
  readonly circuit: Circuit
  /** Wires of a sigil not yet replayed (dormant): drawn at rest. */
  readonly pending: readonly Wire[]
  /** True before the first press on a loaded sigil: everything at rest. */
  readonly dormant: boolean
  /** Progress of this tick's move, 0..1 (1 when still). */
  readonly p: number
  readonly still: boolean
  /** Ignitions of the latest tick (their rays grow during the move). */
  readonly lit: number
  /** The centre is pressed (it burns at once, before the next tick takes it up). */
  readonly held: boolean
  /** Vessels near the pointer when there is no lean (reduced motion): one tone step darker. */
  readonly near: number
  readonly thread: ThreadView | null
  /** A short stub thrown out of a vessel after a tap on touch, 0..1 of its life, or null. */
  readonly stub: { readonly from: Vessel; readonly life: number } | null
  readonly shift: (x: number, y: number) => Pt
}

function wiresOf(view: View): Wire[] {
  return view.dormant ? [...view.pending] : [...view.circuit.wires, ...view.pending]
}

export function looksOf(view: View, nodes: readonly CircuitNode[]): { live: WireLook[]; resting: WireLook[] } {
  const live: WireLook[] = []
  const resting: WireLook[] = []
  const all = wiresOf(view)
  const has = (a: number, b: number): boolean => all.some((w) => w.a === a && w.b === b)
  for (const w of all) {
    const ends = wireEnds(w, nodes, has(w.b, w.a))
    if (!ends) continue
    const isLive = !view.dormant && view.circuit.wires.includes(w)
    if (isLive) live.push(wireLook(view.circuit, w, ends, view.p, !view.still))
    else resting.push({ wire: w, ends, burning: [], beads: [], endBurns: false })
  }
  return { live, resting }
}

function barb(g: CanvasRenderingContext2D, ends: { p: Pt; q: Pt }, alpha: number): void {
  const dx = ends.q.x - ends.p.x
  const dy = ends.q.y - ends.p.y
  const len = Math.hypot(dx, dy)
  const ux = dx / len
  const uy = dy / len
  // clear of the rays of a burning target
  const tip = { x: ends.q.x - ux * 16 * K, y: ends.q.y - uy * 16 * K }
  const back = Math.max(8, 13 * K)
  const spread = Math.max(5, 8 * K)
  g.beginPath()
  g.moveTo(tip.x - ux * back - uy * spread, tip.y - uy * back + ux * spread)
  g.lineTo(tip.x, tip.y)
  g.lineTo(tip.x - ux * back + uy * spread, tip.y - uy * back - ux * spread)
  g.lineWidth = INK.barb
  g.lineJoin = 'miter'
  g.strokeStyle = ink(alpha)
  g.stroke()
}

function drawWire(g: CanvasRenderingContext2D, look: WireLook, resting: boolean): void {
  const { p, q } = look.ends
  line(g, p, q, INK.wire, INK.dormant)
  for (const [a, b] of look.burning) line(g, lerp(p, q, a), lerp(p, q, b), INK.burning, 1)
  const len = Math.hypot(q.x - p.x, q.y - p.y)
  for (const u of look.beads) {
    const h = INK.bead / 2 / len
    line(g, lerp(p, q, Math.max(0, u - h)), lerp(p, q, Math.min(1, u + h)), 9, 1)
  }
  barb(g, look.ends, resting ? 0.45 : look.endBurns ? 1 : 0.7)
}

/** Every crossing gets a small gap in the lower (earlier) stroke; the later wire runs through it. */
function gaps(g: CanvasRenderingContext2D, below: readonly WireLook[], above: WireLook): void {
  for (const low of below) {
    const x = crossing(low.ends.p, low.ends.q, above.ends.p, above.ends.q)
    if (!x) continue
    const len = Math.hypot(low.ends.q.x - low.ends.p.x, low.ends.q.y - low.ends.p.y)
    const half = Math.min(16, (INK.burning / 2 + 4) / Math.max(0.35, x.sin)) / len
    line(g, lerp(low.ends.p, low.ends.q, x.u - half), lerp(low.ends.p, low.ends.q, x.u + half), 11, 1, 'paper')
  }
}

function burningVessel(g: CanvasRenderingContext2D, n: CircuitNode, centre: boolean, rays: number, at: Pt): void {
  const { inner, outer } = bandOf(n, centre)
  g.beginPath()
  g.arc(at.x, at.y, outer, 0, TAU)
  g.arc(at.x, at.y, inner, 0, TAU, true)
  g.fillStyle = ink(0.94)
  g.fill('evenodd')
  if (rays <= 0) return
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * TAU - Math.PI / 2
    const r0 = outer + 4 * K
    const r1 = r0 + (centre ? 8 : 11) * K * rays
    line(g, { x: at.x + Math.cos(a) * r0, y: at.y + Math.sin(a) * r0 }, { x: at.x + Math.cos(a) * r1, y: at.y + Math.sin(a) * r1 }, INK.ray, 1)
  }
}

/** Where a vessel's element sign sits: outward from the centre of the circle, past its rays. */
export function signAt(nodes: readonly CircuitNode[], v: Vessel): Pt {
  const c = nodes[0]
  const n = nodes[v]
  const dx = n.x - c.x
  const dy = n.y - c.y
  const len = Math.hypot(dx, dy) || 1
  const d = bandOf(n, false).outer + 34 * K
  return { x: n.x + (dx / len) * d, y: n.y + (dy / len) * d }
}

/** The element signs, as strokes: fire an upward triangle, water a downward one, air an upward one with a bar. */
export function sign(g: CanvasRenderingContext2D, at: Pt, element: Element): void {
  const s = Math.max(9, 13 * K) // circumradius
  const down = element === 'water'
  const k = down ? -1 : 1
  const top = { x: at.x, y: at.y - s * k }
  const l = { x: at.x - s * 0.866, y: at.y + s * 0.5 * k }
  const r = { x: at.x + s * 0.866, y: at.y + s * 0.5 * k }
  g.beginPath()
  g.moveTo(top.x, top.y)
  g.lineTo(r.x, r.y)
  g.lineTo(l.x, l.y)
  g.closePath()
  g.lineWidth = INK.sign
  g.lineJoin = 'miter'
  g.strokeStyle = ink(1)
  g.stroke()
  if (element === 'air') line(g, { x: at.x - s * 1.05, y: at.y + 0.5 }, { x: at.x + s * 1.05, y: at.y + 0.5 }, INK.sign, 1)
}

function threadLine(g: CanvasRenderingContext2D, nodes: readonly CircuitNode[], t: ThreadView): void {
  const a = nodes[t.from]
  const target = t.snap !== null && t.snap !== t.from ? nodes[t.snap] : null
  let tip: Pt = target ? { x: target.x, y: target.y } : t.tip
  const dx = tip.x - a.x
  const dy = tip.y - a.y
  const len = Math.hypot(dx, dy)
  const r0 = bandOf(a, t.from === 0).outer + 3 * K
  if (len < r0 + 2) return
  const ux = dx / len
  const uy = dy / len
  const p = { x: a.x + ux * r0, y: a.y + uy * r0 }
  if (target) tip = { x: target.x - ux * clearOf(target, false), y: target.y - uy * clearOf(target, false) }
  const q = lerp(p, tip, t.reach)
  line(g, p, q, INK.thread, 1)
  if (target && t.reach >= 1) barb(g, { p, q }, 1)
  else {
    g.beginPath()
    g.arc(q.x, q.y, 4.5, 0, TAU)
    g.fillStyle = ink(1)
    g.fill()
  }
}

export function drawCircuit(g: CanvasRenderingContext2D, view: View, nodes: readonly CircuitNode[]): void {
  if (nodes.length < 10) return
  fit(nodes)
  g.save()
  g.lineCap = 'butt'
  const { live, resting } = looksOf(view, nodes)
  const drawn: WireLook[] = []
  for (const look of [...live, ...resting]) {
    gaps(g, drawn, look)
    drawWire(g, look, !live.includes(look))
    drawn.push(look)
  }
  const wires = view.circuit.wires
  const awake = view.dormant ? 0 : awakeMask(wires)
  const mask = at(view.circuit, 1)
  for (let v = 0; v <= 9; v++) {
    const n = nodes[v]
    const s = view.shift(n.x, n.y)
    const here = { x: n.x + s.x, y: n.y + s.y }
    if (bit(awake, v) && (bit(mask, v) || (v === 0 && view.held))) {
      const growing = bit(view.lit, v) && !view.still
      burningVessel(g, n, v === 0, growing ? view.p : 1, here)
    } else if (bit(view.near, v)) {
      const { inner, outer } = bandOf(n, v === 0)
      g.beginPath()
      g.arc(here.x, here.y, outer, 0, TAU)
      g.arc(here.x, here.y, inner, 0, TAU, true)
      g.fillStyle = ink(0.16)
      g.fill('evenodd')
    }
    if (v > 0 && bit(awake, v)) {
      const e = elementOf(wires, v as Vessel)
      const p = signAt(nodes, v as Vessel)
      if (e) sign(g, { x: p.x + s.x, y: p.y + s.y }, e)
    }
  }
  if (view.thread) threadLine(g, nodes, view.thread)
  if (view.stub && view.stub.life < 1) {
    const n = nodes[view.stub.from]
    const c = nodes[0]
    const len = Math.hypot(n.x - c.x, n.y - c.y) || 1
    const reach = 20 * Math.sin(Math.PI * view.stub.life)
    const r0 = bandOf(n, false).outer + 3 * K
    const ux = (n.x - c.x) / len
    const uy = (n.y - c.y) / len
    if (reach > 2) line(g, { x: n.x + ux * r0, y: n.y + uy * r0 }, { x: n.x + ux * (r0 + reach), y: n.y + uy * (r0 + reach) }, INK.thread, 1)
  }
  g.restore()
}

/**
 * At night: every burning vessel is a lamp, and the wires can be followed in the dark. Call after the scene has
 * drawn its own dimming; this takes dimming away (destination-out).
 */
export function veilCircuit(g: CanvasRenderingContext2D, view: View, nodes: readonly CircuitNode[]): void {
  if (nodes.length < 10) return
  fit(nodes)
  g.save()
  g.globalCompositeOperation = 'destination-out'
  g.lineCap = 'round'
  const { live, resting } = looksOf(view, nodes)
  for (const look of [...live, ...resting]) {
    line(g, look.ends.p, look.ends.q, 18, live.includes(look) ? 0.6 : 0.4)
    for (const [a, b] of look.burning) line(g, lerp(look.ends.p, look.ends.q, a), lerp(look.ends.p, look.ends.q, b), 22, 0.95)
  }
  const awake = view.dormant ? 0 : awakeMask(view.circuit.wires)
  const mask = at(view.circuit, 1)
  for (let v = 0; v <= 9; v++) {
    const n = nodes[v]
    if (bit(awake, v) && (bit(mask, v) || (v === 0 && view.held))) {
      const lamp = g.createRadialGradient(n.x, n.y, 0, n.x, n.y, 72)
      lamp.addColorStop(0, 'rgba(0,0,0,1)')
      lamp.addColorStop(0.45, 'rgba(0,0,0,0.85)')
      lamp.addColorStop(1, 'rgba(0,0,0,0)')
      g.fillStyle = lamp
      g.fillRect(n.x - 72, n.y - 72, 144, 144)
    } else if (bit(awake, v)) {
      g.beginPath()
      g.arc(n.x, n.y, bandOf(n, v === 0).outer + 6, 0, TAU)
      g.fillStyle = 'rgba(0,0,0,0.55)'
      g.fill()
    }
    if (v > 0 && bit(awake, v)) {
      const p = signAt(nodes, v as Vessel)
      g.beginPath()
      g.arc(p.x, p.y, 16, 0, TAU)
      g.fillStyle = 'rgba(0,0,0,0.7)'
      g.fill()
    }
  }
  const t = view.thread
  if (t) {
    const a = nodes[t.from]
    line(g, a, t.snap !== null ? nodes[t.snap] : t.tip, 20, 0.85)
  }
  g.restore()
}
