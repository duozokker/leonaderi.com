/**
 * The hidden circuit of the great circle: pure logic, no DOM.
 *
 * Ten vessels: 0 is the centre (the hand), 1 to 9 are the products in row order, clockwise from the top.
 * A wire is a directed chord a -> b. One rule: a vessel burns when nothing reaching it burns
 * (out_v(t) = NOT OR over wires w into v of out_{w.a}(t - delay(w))). Only awake vessels (with at least one wire)
 * take part. The delay of a wire is its distance around the rim, so the geometry sets the rhythm.
 */

export type Vessel = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9
export type Product = Exclude<Vessel, 0>
export type Wire = { readonly a: Vessel; readonly b: Product }

/**
 * Wires in build order, the burning masks oldest -> newest (bit v = vessel v burns), and the vessels that were
 * awake at the last tick (a vessel that wakes with inputs wakes dark).
 */
export type Circuit = { wires: Wire[]; hist: number[]; woke: number }

export const MAX_WIRES = 24
/** States kept for rewinding: one revolution of the sixty teeth. */
export const HISTORY = 60
/** Default tick length in ms. Never arcade-fast. */
export const TICK_MS = 320
/** Bits of the nine products in a mask. */
export const PRODUCTS = 0x3fe

export function createCircuit(wires: readonly Wire[] = []): Circuit {
  return { wires: [...wires], hist: [0], woke: 0 }
}

export function isVessel(v: number): v is Vessel {
  return Number.isInteger(v) && v >= 0 && v <= 9
}

/** Ticks a wire takes: how many vessels it skips around the rim (1..4); every wire out of the centre takes 1. */
export function delay(w: Wire): number {
  if (w.a === 0) return 1
  const d = Math.abs(w.a - w.b)
  return Math.min(d, 9 - d)
}

/** The mask k ticks ago (k = 1: the current state). Before the beginning everything was dark. */
export function at(c: Circuit, k: number): number {
  return c.hist[c.hist.length - k] ?? 0
}

export const bit = (mask: number, v: number): number => (mask >> v) & 1

/** Vessels with at least one wire, as a mask. */
export function awakeMask(wires: readonly Wire[]): number {
  let m = 0
  for (const w of wires) m |= (1 << w.a) | (1 << w.b)
  return m
}

/** How many wires reach each vessel (index 0..9). */
export function inputCounts(wires: readonly Wire[]): number[] {
  const n = new Array<number>(10).fill(0)
  for (const w of wires) n[w.b]++
  return n
}

export type Step = { readonly mask: number; readonly lit: number }

/**
 * One tick. Every vessel reads only the past (`hist`), so the order in which vessels are visited cannot matter.
 * `lit` holds the ignitions (products that went dark -> burning): they are what may sound.
 *
 * A vessel that wakes with inputs wakes dark: its feeders were asleep, so the dark past it would read is not a
 * denial anyone made. Without this the first wire a -> b would light both ends for a tick.
 */
export function step(c: Circuit, held: boolean): Step {
  const awake = awakeMask(c.wires)
  const born = awake & ~c.woke
  c.woke = awake
  let m = held && bit(awake, 0) ? 1 : 0
  for (let v = 1; v <= 9; v++) {
    if (!bit(awake, v)) continue
    let fed = bit(born, v) === 1 && c.wires.some((w) => w.b === v)
    for (const w of c.wires) {
      if (fed) break
      if (w.b === v && bit(at(c, delay(w)), w.a) === 1) {
        fed = true
        break
      }
    }
    if (!fed) m |= 1 << v
  }
  const prev = at(c, 1)
  c.hist.push(m)
  if (c.hist.length > HISTORY + 1) c.hist.shift()
  return { mask: m, lit: m & ~prev & PRODUCTS }
}

/** One tick back. `lit` holds the reverse ignitions (burning again after the step that put them out). */
export function rewind(c: Circuit): Step | null {
  if (c.hist.length < 2) return null
  const gone = c.hist.pop() ?? 0
  const now = at(c, 1)
  return { mask: now, lit: now & ~gone & PRODUCTS }
}

export type Toggle = 'made' | 'cut' | 'refused' | 'invalid'

/** Whether a -> b may exist at all (not into the centre, not to itself, both vessels). */
export function validWire(a: number, b: number): boolean {
  return isVessel(a) && isVessel(b) && b !== 0 && a !== b
}

/** Draws a -> b, or cuts it if it is there. A 25th wire is refused. */
export function toggleWire(c: Circuit, a: number, b: number, limit = MAX_WIRES): Toggle {
  if (!validWire(a, b)) return 'invalid'
  const i = c.wires.findIndex((w) => w.a === a && w.b === b)
  if (i >= 0) {
    c.wires.splice(i, 1)
    return 'cut'
  }
  if (c.wires.length >= limit) return 'refused'
  c.wires.push({ a: a as Vessel, b: b as Product })
  return 'made'
}

/** Cuts every wire on a vessel; v = 0 cuts everything. Returns how many were cut. */
export function cutVessel(c: Circuit, v: Vessel): number {
  const before = c.wires.length
  c.wires = v === 0 ? [] : c.wires.filter((w) => w.a !== v && w.b !== v)
  return before - c.wires.length
}

/** What a vessel's inputs make it: fire (none), water (one), air (two or more). Null when it sleeps. */
export type Element = 'fire' | 'water' | 'air'

export function elementOf(wires: readonly Wire[], v: Vessel): Element | null {
  if (v === 0 || !bit(awakeMask(wires), v)) return null
  const n = inputCounts(wires)[v]
  return n === 0 ? 'fire' : n === 1 ? 'water' : 'air'
}

// ---------- the sigil: wires in build order, `ab.ab.ab`

const SIGIL = /^\d\d(\.\d\d){0,23}$/

export function encode(wires: readonly Wire[]): string {
  return wires.map((w) => `${w.a}${w.b}`).join('.')
}

/** The wires of a sigil (a leading `#` is allowed). Anything that breaks a rule rejects the whole sigil: []. */
export function decode(text: string | null | undefined): Wire[] {
  if (typeof text !== 'string') return []
  const s = text.startsWith('#') ? text.slice(1) : text
  if (!SIGIL.test(s)) return []
  const wires: Wire[] = []
  const seen = new Set<string>()
  for (const pair of s.split('.')) {
    const a = Number(pair[0])
    const b = Number(pair[1])
    if (!validWire(a, b) || seen.has(pair)) return []
    seen.add(pair)
    wires.push({ a: a as Vessel, b: b as Product })
  }
  return wires
}

export function isSigil(text: string | null | undefined): boolean {
  return decode(text).length > 0
}

// ---------- sound

/**
 * F# minor pentatonic rising clockwise from vessel 1 (F#3 A3 B3 C#4 E4 F#4 A4 B4 C#5), in semitones from the
 * piano's A3, so the circle sits in the key of the sky (F# Dorian) and of the other notes (A major pentatonic).
 */
export const SCALE = [-3, 0, 2, 4, 7, 9, 12, 14, 16]
/** A small fixed detune per vessel in cents (the samples are already a little out of tune). */
export const DETUNE = [4, -3, 5, -5, 2, -4, 3, -2, 5]

export function pitchOf(v: Product): number {
  return SCALE[v - 1] + DETUNE[v - 1] / 100
}

/** Which ignitions sound: at most `perTick` a tick, lowest vessel first, each vessel at most once per `gap` ticks. */
export type NoteGate = { readonly last: number[]; readonly perTick: number; readonly gap: number }

export function createNoteGate(perTick = 2, gap = 4): NoteGate {
  return { last: new Array<number>(10).fill(-Infinity), perTick, gap }
}

/** `beat` must grow by one with every tick or rewind that is offered. Returns the vessels that may sound. */
export function gateNotes(gate: NoteGate, lit: number, beat: number): Product[] {
  const out: Product[] = []
  for (let v = 1; v <= 9 && out.length < gate.perTick; v++) {
    if (!bit(lit, v) || beat - gate.last[v] < gate.gap) continue
    gate.last[v] = beat
    out.push(v as Product)
  }
  return out
}

// ---------- the clock

/** Turns elapsed time into ticks: at most one per call, and a long gap (hidden tab, scrolled away) is forgotten. */
export type Clock = { acc: number; readonly tickMs: number; readonly maxGapMs: number }

export function createClock(tickMs = TICK_MS, maxGapMs = 1000): Clock {
  return { acc: 0, tickMs, maxGapMs }
}

/** Adds `dtMs` and returns how many ticks to run now (0 or 1). */
export function advance(clock: Clock, dtMs: number): number {
  if (!(dtMs >= 0) || dtMs > clock.maxGapMs) {
    clock.acc = 0
    return 0
  }
  clock.acc += dtMs
  if (clock.acc < clock.tickMs) return 0
  // never catch up: one tick; a frame's jitter is kept, a stall is dropped (the tick starts afresh)
  const rest = clock.acc - clock.tickMs
  clock.acc = rest < clock.tickMs / 4 ? rest : 0
  return 1
}

/** How far the current tick has run, 0..1. */
export function phase(clock: Clock): number {
  return Math.min(1, Math.max(0, clock.acc / clock.tickMs))
}
