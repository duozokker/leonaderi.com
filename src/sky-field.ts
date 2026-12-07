/**
 * The night sky as pure functions: no DOM, so the build can render a still frame from the same
 * code and tests can check it.
 *
 * The galaxy is made of Leo's words. They sit on elliptical rings round a core high in the sky,
 * one row apart where the rings are flat, and each ring slides its text along itself one whole
 * cell at a time, faster near the core than at the rim (differential rotation). Where a word is
 * shown is decided by a density wave: two trailing spiral arms that turn rigidly and slowly at
 * their own speed. Words flow through the arms the way stars do in a real galaxy, so the arms
 * never wind up: after ten minutes the picture has the same structure as after ten seconds, only
 * the words have moved on. Seen from afar a word is one star; up close it is readable.
 */

import { SKY_WORDS } from '../build/sky-words.ts'

/** A hash of two integers, in [0, 1). */
export function hash2(a: number, b: number): number {
  let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

/** A small seeded generator (mulberry32), in [0, 1). */
export function random(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const SPACE = 32

/** The text on the rings: for ring k, `half[k]` characters for the top half and as many for the bottom. */
export type Rings = {
  count: number
  start: Int32Array
  half: Int32Array
  chars: Uint8Array
  /** Per character: the threshold its word needs to be shown, in [0, 1); 2 for spaces. */
  need: Float32Array
  /** Per character: 1 where a word begins. */
  first: Uint8Array
}

/** Fills `count` rings whose half-lengths are `halves` with words, deterministically. */
export function makeRings(halves: readonly number[], words: readonly string[] = SKY_WORDS): Rings {
  const count = halves.length
  const start = new Int32Array(count)
  const half = new Int32Array(count)
  let total = 0
  for (let k = 0; k < count; k++) {
    start[k] = total
    half[k] = halves[k]
    total += 2 * halves[k]
  }
  const chars = new Uint8Array(total).fill(SPACE)
  const need = new Float32Array(total).fill(2)
  const first = new Uint8Array(total)
  let word = 0
  for (let k = 0; k < count; k++) {
    for (let side = 0; side < 2; side++) {
      const next = random(k * 2 + side + 1)
      const base = start[k] + side * half[k]
      const end = base + half[k]
      let at = base + Math.floor(next() * 3)
      for (let tries = 0; tries < 400; tries++) {
        const text = words[Math.floor(next() * words.length)]
        if (at + text.length > end) {
          if (end - at < 3) break
          continue
        }
        const threshold = hash2(word++, 977)
        for (let i = 0; i < text.length; i++) {
          chars[at + i] = text.charCodeAt(i)
          need[at + i] = text.charCodeAt(i) === SPACE ? 2 : threshold
        }
        first[at] = 1
        at += text.length + 1 + Math.floor(next() * next() * 4)
      }
    }
  }
  return { count, start, half, chars, need, first }
}

export type Rect = { col: number; row: number; cols: number; rows: number }

export type Shape = {
  cols: number
  rows: number
  /** Cell size in CSS pixels. */
  cw: number
  ch: number
  /** The core, in CSS pixels from the top left of the field. */
  cx: number
  cy: number
  /** Flattening of the disc: 1 is round, 0.5 is twice as wide as tall (in pixels). */
  q: number
  /** Scale length of the disc in pixels. */
  scale: number
  /** Areas kept dark around real text, in cells. */
  quiet?: readonly Rect[]
}

export type Field = {
  shape: Shape
  rings: Rings
  /** Per cell: its ring, or -1 outside the galaxy. */
  ring: Int16Array
  /** Per cell: position along its ring in characters, increasing to the right on both halves. */
  arc: Float32Array
  /** Per cell: 1 on the bottom half of its ring. */
  low: Uint8Array
  /** Per cell: steady brightness of the core, and the share of the disc the arms modulate. */
  core: Float32Array
  disc: Float32Array
  /** Per cell: the spiral phase of the arms at time 0. */
  phase: Float32Array
  /** Per ring: how many characters it slides per second, and scratch space for one frame. */
  speed: Float32Array
  shift: Float32Array
  /** Per cell: a background star (character code, 0 for none) and its ink (1-3). */
  star: Uint8Array
  starInk: Uint8Array
}

/** The look of the galaxy. */
export const LOOK = {
  /** Number of arms, their pitch angle in degrees, and seconds per turn of the arm pattern. */
  arms: 2,
  pitch: 18,
  turn: 900,
  /** Fastest slide of a ring, in characters per second. */
  slide: 1.9,
  /** Brightness and radius of the core, in disc scale lengths. */
  core: 2.4,
  coreRadius: 0.8,
  /** Brightness and fall-off of the disc. */
  disc: 3,
  discFall: 1.8,
  /** Light between the arms, and how sharp the arm crests are (a power of a raised cosine). */
  floor: 0,
  crest: 3,
}

/** How fast the text on a ring at radius `r` (in disc scale lengths) slides, in characters per second. */
export function slideSpeed(r: number): number {
  // Rises like a solid body near the core, peaks, then falls slowly outwards.
  return (LOOK.slide * 2.1 * r) / (1 + r * r) ** 0.75
}

/** The share of the disc lit by the arms at spiral phase `psi`: narrow bright crests over a dim floor. */
export function armLight(psi: number): number {
  const a = 0.5 + 0.5 * Math.cos(psi)
  return LOOK.floor + (1 - LOOK.floor) * a ** LOOK.crest
}

function smooth(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

const STARS = ".'.`.,+.*"

/** Precomputes everything that depends only on the size of the field. */
export function makeField(shape: Shape): Field {
  const { cols, rows, cw, ch, cx, cy, q, scale } = shape
  const n = cols * rows
  const pitch = Math.tan((LOOK.pitch * Math.PI) / 180)
  const gap = ch / q
  const corner = Math.max(
    Math.hypot(cx, cy / q),
    Math.hypot(cols * cw - cx, cy / q),
    Math.hypot(cx, (rows * ch - cy) / q),
    Math.hypot(cols * cw - cx, (rows * ch - cy) / q),
  )
  const reach = Math.min(corner, scale * 5.5)
  const count = Math.max(1, Math.ceil(reach / gap))
  const halves: number[] = []
  const speed = new Float32Array(count)
  for (let k = 0; k < count; k++) {
    const radius = (k + 0.5) * gap
    halves.push(Math.max(4, Math.round((Math.PI * radius) / cw)))
    speed[k] = slideSpeed(radius / scale)
  }
  const rings = makeRings(halves)
  const ring = new Int16Array(n).fill(-1)
  const arc = new Float32Array(n)
  const low = new Uint8Array(n)
  const core = new Float32Array(n)
  const disc = new Float32Array(n)
  const phase = new Float32Array(n)
  const star = new Uint8Array(n)
  const starInk = new Uint8Array(n)
  const height = rows * ch
  const quiet = shape.quiet ?? []
  const centre = Math.floor(cx / cw)
  for (let row = 0; row < rows; row++) {
    const dy = (row + 0.5) * ch - cy
    // Thinning towards the dusk below and a little towards the top of the page.
    const fade = smooth(height, height * 0.55, (row + 0.5) * ch) * smooth(0, ch * 3, (row + 0.5) * ch)
    for (let col = 0; col < cols; col++) {
      const i = row * cols + col
      const dx = (col + 0.5) * cw - cx
      const r = Math.hypot(dx, dy / q)
      let calm = 1
      for (const z of quiet) {
        const ox = Math.max(z.col - col, 0, col - (z.col + z.cols - 1))
        const oy = Math.max(z.row - row, 0, row - (z.row + z.rows - 1))
        calm = Math.min(calm, smooth(0, 4, Math.hypot(ox * 0.6, oy * 1.2)))
      }
      const k = Math.floor(r / gap)
      if (k < count) {
        const theta = Math.atan2(dy / q, dx)
        const radius = (k + 0.5) * gap
        ring[i] = k
        low[i] = dy >= 0 ? 1 : 0
        arc[i] = ((dy >= 0 ? -theta : theta) * radius) / cw
        const x = r / scale
        core[i] = LOOK.core * Math.exp(-((x / LOOK.coreRadius) ** 2)) * fade * calm
        disc[i] = LOOK.disc * Math.exp(-x / LOOK.discFall) * smooth(0.1, 0.7, x) * fade * calm
        phase[i] = LOOK.arms * theta + Math.log(Math.max(r, 1) / scale) / pitch
      }
      // Background stars: sparse, steady, fewer towards the dusk; stable relative to the centre.
      const h = hash2(col - centre, row)
      const density = 0.006 * smooth(height * 1.02, height * 0.45, (row + 0.5) * ch)
      if (h < density * calm) {
        const pick = hash2(row, col - centre)
        star[i] = STARS.charCodeAt(Math.floor(pick * STARS.length))
        starInk[i] = pick > 0.86 ? 2 : 1
      }
    }
  }
  return { shape, rings, ring, arc, low, core, disc, phase, speed, shift: new Float32Array(count), star, starInk }
}

/** Which character of which ring a cell shows at time `t` (seconds). */
export function lookup(field: Field, col: number, row: number, t: number): { ring: number; index: number } | null {
  const i = row * field.shape.cols + col
  const k = field.ring[i]
  if (k < 0) return null
  const half = field.rings.half[k]
  const shift = field.speed[k] * t
  const pos = Math.floor(field.low[i] ? field.arc[i] + shift : field.arc[i] - shift)
  const index = field.rings.start[k] + (field.low[i] ? half : 0) + (((pos % half) + half) % half)
  return { ring: k, index }
}

/**
 * Renders rows `from` to `to` (exclusive) at time `t` into `codes` (character codes, 32 for none)
 * and `inks` (0 none, 1 dim, 2 mid, 3 bright), one entry per cell.
 */
export function renderField(
  field: Field,
  t: number,
  codes: Uint8Array,
  inks: Uint8Array,
  from = 0,
  to = field.shape.rows,
): void {
  const { cols } = field.shape
  const { start, half, chars, need, first } = field.rings
  const turn = (LOOK.arms * 2 * Math.PI * t) / LOOK.turn
  const { speed, shift } = field
  for (let k = 0; k < speed.length; k++) shift[k] = speed[k] * t
  for (let row = from; row < to; row++) {
    let before = -1
    for (let col = 0, i = row * cols; col < cols; col++, i++) {
      let code = SPACE
      let ink = 0
      const k = field.ring[i]
      if (k >= 0) {
        const h = half[k]
        const p = Math.floor(field.low[i] ? field.arc[i] + shift[k] : field.arc[i] - shift[k])
        const at = start[k] + (field.low[i] ? h : 0) + (((p % h) + h) % h)
        const c = chars[at]
        // Where a row crosses its ring at a slant it samples a letter more than once: the repeats
        // are drawn a step dimmer, so slanted text reads as streaks behind spaced letters.
        const again = at === before
        before = at
        if (c !== SPACE) {
          const light = field.core[i] + field.disc[i] * armLight(field.phase[i] - turn)
          const n = need[at]
          if (light > n) {
            code = c
            ink = light - n > 0.55 ? 3 : light - n > 0.18 ? 2 : 1
            if (again) ink = ink > 1 ? ink - 1 : 0
          } else if (first[at] && !again && light > n * 0.4) {
            code = 46
            ink = 1
          }
          if (!ink) code = SPACE
        }
      }
      if (code === SPACE && field.star[i]) {
        code = field.star[i]
        ink = field.starInk[i]
      }
      codes[i] = code
      inks[i] = ink
    }
  }
}

/** The moment the still frame shows (for visitors without JavaScript or without motion). */
export const STILL_TIME = 42

/** The field at `STILL_TIME` as plain text rows, one ink: for the page without JavaScript. */
export function stillFrame(shape: Shape): string[] {
  const field = makeField(shape)
  const n = shape.cols * shape.rows
  const codes = new Uint8Array(n)
  const inks = new Uint8Array(n)
  renderField(field, STILL_TIME, codes, inks)
  const out: string[] = []
  for (let row = 0; row < shape.rows; row++) {
    out.push(String.fromCharCode(...codes.subarray(row * shape.cols, (row + 1) * shape.cols)))
  }
  return out
}

/** The shape of the galaxy for a field of this size: wider and flatter on wide screens. */
export function galaxyShape(cols: number, rows: number, cw: number, ch: number, quiet: Rect[] = []): Shape {
  const width = cols * cw
  const wide = width >= 736
  return {
    cols,
    rows,
    cw,
    ch,
    cx: Math.floor(cols / 2) * cw + cw / 2,
    cy: rows * ch * (wide ? 0.31 : 0.27),
    q: wide ? 0.5 : 0.62,
    scale: wide ? Math.min(width * 0.13, 260) : width * 0.3,
    quiet,
  }
}

/* Constellations: his interests, each a small figure of bright stars. */

export type Cell = readonly [col: number, row: number]
export type Constellation = { word: string; rate: number; stars: readonly Cell[]; links: readonly (readonly [number, number])[] }

/** Positions in cells (columns are 0.6 of a row wide, so figures are drawn about twice as wide as tall). */
export const CONSTELLATIONS: readonly Constellation[] = [
  {
    // A beat: four steps and an accent.
    word: 'beats',
    rate: 1,
    stars: [[0, 4], [6, 1], [11, 4], [17, 2], [22, 5]],
    links: [[0, 1], [1, 2], [2, 3], [3, 4]],
  },
  {
    // A camera: a body and its lens.
    word: 'vlogs',
    rate: 9 / 8,
    stars: [[0, 1], [13, 0], [14, 5], [1, 6], [7, 3], [19, 2]],
    links: [[0, 1], [1, 2], [2, 3], [3, 0], [1, 5]],
  },
  {
    // Two brackets facing each other.
    word: 'code',
    rate: 5 / 4,
    stars: [[6, 0], [0, 3], [6, 6], [14, 0], [20, 3], [14, 6]],
    links: [[0, 1], [1, 2], [3, 4], [4, 5]],
  },
  {
    // A spanner, or a branch: tinkering.
    word: 'tinkering',
    rate: 3 / 2,
    stars: [[0, 0], [4, 2], [11, 3], [18, 5], [24, 4], [21, 7], [8, 6]],
    links: [[0, 1], [1, 2], [2, 3], [3, 4], [3, 5], [2, 6]],
  },
]

/** The cells of a straight line from `a` to `b`, without the two ends, each with a character for its slope. */
export function linePath(a: Cell, b: Cell): { col: number; row: number; char: string }[] {
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  // A row is about twice as tall as a column is wide, so slopes are judged in pixels.
  const slope = Math.abs(dy * 2) / Math.max(1e-9, Math.abs(dx))
  const char = slope < 0.45 ? '-' : slope > 3 ? '|' : dx > 0 === dy > 0 ? '\\' : '/'
  const steps = Math.max(Math.abs(dx), Math.abs(dy))
  const out: { col: number; row: number; char: string }[] = []
  for (let s = 1; s < steps; s++) {
    out.push({ col: a[0] + Math.round((dx * s) / steps), row: a[1] + Math.round((dy * s) / steps), char })
  }
  return out
}

/** A constellation as two layers of text of the same size: its stars, and the lines between them. */
export function figure(c: Constellation): { stars: string[]; lines: string[] } {
  const cols = Math.max(...c.stars.map((s) => s[0])) + 1
  const rows = Math.max(...c.stars.map((s) => s[1])) + 1
  const grid = (): string[][] => Array.from({ length: rows }, () => Array<string>(cols).fill(' '))
  const stars = grid()
  const lines = grid()
  for (const [col, row] of c.stars) stars[row][col] = '*'
  for (const [a, b] of c.links) {
    for (const cell of linePath(c.stars[a], c.stars[b])) {
      if (stars[cell.row][cell.col] === ' ') lines[cell.row][cell.col] = cell.char
    }
  }
  return { stars: stars.map((r) => r.join('')), lines: lines.map((r) => r.join('')) }
}

/* Shooting stars */

export type Meteor = {
  /** Head position per frame, in cells. */
  heads: Cell[]
  /** Tail length in cells. */
  tail: number
  /** 1 when it flies to the right, -1 to the left. */
  dir: number
  /** Rows it drops per column. */
  slope: number
}

/**
 * A shooting star: 8 to 11 frames (under a second at 12 fps), stepping whole cells, with a tail
 * of 5 to 9 cells. It stays inside columns 0 to `cols` and rows `top` to `bottom` (exclusive),
 * tail included; null when that part of the sky is too small.
 */
export function meteor(seed: number, cols: number, top: number, bottom: number): Meteor | null {
  const next = random(seed)
  const frames = 8 + Math.floor(next() * 4)
  const tail = 5 + Math.floor(next() * 5)
  const speed = 3 + Math.floor(next() * 3)
  const dir = next() < 0.5 ? -1 : 1
  const slope = 1 / speed
  const back = Math.ceil(tail * slope)
  const spanX = speed * (frames - 1) + tail
  const spanY = frames - 1 + back
  if (cols <= spanX || bottom - top <= spanY) return null
  const left = Math.floor(next() * (cols - spanX))
  const y0 = top + back + Math.floor(next() * (bottom - top - spanY))
  const heads: Cell[] = []
  for (let f = 0; f < frames; f++) {
    const x = left + tail + speed * f
    heads.push([dir > 0 ? x : cols - 1 - x, y0 + f])
  }
  return { heads, tail, dir, slope }
}

/** The cells of the tail behind the head at frame `f`, nearest first: only cells it has crossed. */
export function meteorTail(m: Meteor, f: number): Cell[] {
  const frame = Math.min(f, m.heads.length - 1)
  const [hx, hy] = m.heads[frame]
  const travelled = Math.abs(hx - m.heads[0][0])
  const out: Cell[] = []
  for (let s = 1; s <= Math.min(m.tail, travelled); s++) out.push([hx - m.dir * s, hy - Math.round(s * m.slope)])
  return out
}

/* The rocket: a stand-in until art/rocket-*.txt exist (the build inlines those in its place). */

export const ROCKET_WIDE = ['  ^  ', ' /_\\ ', ' | | ', ' |o| ', ' | | ', '/|_|\\']
export const ROCKET_NARROW = [' ^ ', '/_\\', '|o|', '|_|']
export const ROCKET_FLAMES = [
  [" ':' ", "  '  "],
  [' ";" ', ' \':\' '],
  [" .:. ", "  :  "],
]
