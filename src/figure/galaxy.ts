/**
 * The galaxy of words, as pure functions on a grid of character cells.
 *
 * The words sit on elliptical rings round a core, one row apart where the rings are flat, and each ring
 * slides its text along itself one whole cell at a time, faster near the core than at the rim. Where a word
 * is shown is decided by a density wave: two trailing spiral arms that turn rigidly and slowly at their own
 * speed. Words flow through the arms the way stars do, so the arms never wind up. Where a row crosses its
 * ring at a slant it samples a letter more than once: that is what cripples the words into streaks.
 */

import { SKY_WORDS } from './words.ts'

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

/** Fills rings whose half-lengths are `halves` with words, deterministically. */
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

export type CellRect = { col: number; row: number; cols: number; rows: number }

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
  /** Where the field thins out towards the lower edge: shares of its height where that begins and ends. */
  fade: readonly [number, number]
  /** Areas kept dark, in cells. */
  quiet?: readonly CellRect[]
  /**
   * The words stand in level rows instead of on rings, and each is lit or dark as a whole: for a field too
   * narrow for the rings to lie flat in, where they would cross every row at a slant. The light is the same.
   */
  level?: boolean
  /** The core's and the disc's brightness, as shares of the look's: whole words need less light to fill a field. */
  light?: readonly [core: number, disc: number]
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
  /** Cells of the background stars outside the galaxy, for twinkling. */
  loose: number[]
  /** In a level field, per character on the rings: the characters of its word before it and after it. */
  word: { before: Uint8Array; after: Uint8Array } | null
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
  core: 2.6,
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
  const level = shape.level === true
  const [coreLight, discLight] = shape.light ?? [1, 1]
  // In a level field a ring is the row that far above the core and the row that far below it.
  const coreRow = Math.floor(cy / ch)
  const count = level ? Math.max(coreRow, rows - 1 - coreRow) + 1 : Math.max(1, Math.ceil(reach / gap))
  const halves: number[] = []
  const speed = new Float32Array(count)
  for (let k = 0; k < count; k++) {
    const radius = (k + 0.5) * gap
    halves.push(level ? cols * 3 + 7 * (k % 5) : Math.max(4, Math.round((Math.PI * radius) / cw)))
    speed[k] = slideSpeed(radius / scale)
  }
  const rings = makeRings(halves)
  const word = level ? wordsOf(rings) : null
  const ring = new Int16Array(n).fill(-1)
  const arc = new Float32Array(n)
  const low = new Uint8Array(n)
  const core = new Float32Array(n)
  const disc = new Float32Array(n)
  const phase = new Float32Array(n)
  const star = new Uint8Array(n)
  const starInk = new Uint8Array(n)
  const loose: number[] = []
  const height = rows * ch
  const quiet = shape.quiet ?? []
  const centre = Math.floor(cx / cw)
  for (let row = 0; row < rows; row++) {
    const y = (row + 0.5) * ch
    const dy = y - cy
    // Thinning towards the lower edge and a little towards the top of the page.
    const fade = smooth(height * shape.fade[1], height * shape.fade[0], y) * smooth(0, ch * 3, y)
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
      const k = level ? Math.abs(row - coreRow) : Math.floor(r / gap)
      if (k < count) {
        const theta = Math.atan2(dy / q, dx)
        const radius = (k + 0.5) * gap
        ring[i] = k
        low[i] = level ? (row >= coreRow ? 1 : 0) : dy >= 0 ? 1 : 0
        arc[i] = level ? col : ((dy >= 0 ? -theta : theta) * radius) / cw
        const x = r / scale
        core[i] = coreLight * LOOK.core * Math.exp(-((x / LOOK.coreRadius) ** 2)) * fade * calm
        disc[i] = discLight * LOOK.disc * Math.exp(-x / LOOK.discFall) * smooth(0.1, 0.7, x) * fade * calm
        phase[i] = LOOK.arms * theta + Math.log(Math.max(r, 1) / scale) / pitch
      }
      // Background stars: sparse, steady, fewer towards the lower edge; stable relative to the centre.
      const h = hash2(col - centre, row)
      const density = 0.0075 * smooth(height * 1.02, height * 0.45, y)
      if (h < density * calm) {
        const pick = hash2(row, col - centre)
        star[i] = STARS.charCodeAt(Math.floor(pick * STARS.length))
        starInk[i] = pick > 0.86 ? 3 : pick > 0.6 ? 2 : 1
        loose.push(i)
      }
    }
  }
  return { shape, rings, ring, arc, low, core, disc, phase, speed, shift: new Float32Array(count), star, starInk, loose, word }
}

/** Per character of the rings: how many characters of its word stand before it and after it (0 for spaces between words). */
function wordsOf(rings: Rings): { before: Uint8Array; after: Uint8Array } {
  const before = new Uint8Array(rings.chars.length)
  const after = new Uint8Array(rings.chars.length)
  for (let k = 0; k < rings.count; k++) {
    for (let side = 0; side < 2; side++) {
      const base = rings.start[k] + side * rings.half[k]
      const end = base + rings.half[k]
      for (let at = base; at < end; at++) {
        if (!rings.first[at]) continue
        // up to the next word's first letter, less the spaces between the two; a phrase keeps its own spaces
        let last = at
        for (let i = at + 1; i < end && !rings.first[i]; i++) if (rings.need[i] < 2) last = i
        for (let i = at; i <= last; i++) {
          before[i] = i - at
          after[i] = last - i
        }
      }
    }
  }
  return { before, after }
}

/**
 * Renders the field at time `t` into `codes` (character codes, 32 for none) and `inks`
 * (0 none, 1 dim, 2 mid, 3 bright), one entry per cell.
 */
export function renderField(field: Field, t: number, codes: Uint8Array, inks: Uint8Array): void {
  const { cols, rows } = field.shape
  const { start, half, chars, need, first } = field.rings
  const turn = (LOOK.arms * 2 * Math.PI * t) / LOOK.turn
  const { speed, shift } = field
  for (let k = 0; k < speed.length; k++) shift[k] = speed[k] * t
  for (let row = 0; row < rows; row++) {
    let before = -1
    for (let col = 0, i = row * cols; col < cols; col++, i++) {
      let code = SPACE
      let ink = 0
      let taken = false
      const k = field.ring[i]
      if (k >= 0) {
        const h = half[k]
        const p = Math.floor(field.low[i] ? field.arc[i] + shift[k] : field.arc[i] - shift[k])
        const at = start[k] + (field.low[i] ? h : 0) + (((p % h) + h) % h)
        const c = chars[at]
        // Repeats of a letter along a slanted crossing are drawn a step dimmer: streaks behind spaced letters.
        const again = at === before
        before = at
        // In a level field a word is whole or absent: it takes its light where its middle stands, and it is
        // not shown while any of it is outside the field. A space inside a phrase belongs to the phrase.
        let j = i
        let whole = true
        let n = need[at]
        if (field.word && (c !== SPACE || (field.word.before[at] > 0 && field.word.after[at] > 0))) {
          const from = col - field.word.before[at]
          const to = col + field.word.after[at]
          whole = from >= 0 && to < cols
          j = row * cols + ((from + to) >> 1)
          n = need[at - field.word.before[at]]
        }
        const light = whole && n < 2 ? field.core[j] + field.disc[j] * armLight(field.phase[j] - turn) : 0
        if (c === SPACE) {
          // no star in the gap of a phrase that is showing
          taken = n < 2 && light > n
        } else {
          if (light > n) {
            code = c
            ink = light - n > 0.55 ? 3 : light - n > 0.18 ? 2 : 1
            if (again) ink = ink > 1 ? ink - 1 : 0
          } else if (!field.word && first[at] && !again && light > n * 0.4) {
            code = 46
            ink = 1
          }
          if (!ink) code = SPACE
        }
      }
      if (code === SPACE && !taken && field.star[i]) {
        code = field.star[i]
        ink = field.starInk[i]
      }
      codes[i] = code
      inks[i] = ink
    }
    // Among whole words a star that touches one reads as its full stop: it is left out.
    if (field.word) {
      for (let col = 0, i = row * cols; col < cols; col++, i++) {
        if (!field.star[i] || codes[i] !== field.star[i]) continue
        const lettered = (j: number): boolean => inks[j] > 0 && !(field.star[j] && codes[j] === field.star[j])
        if ((col > 0 && lettered(i - 1)) || (col + 1 < cols && lettered(i + 1))) {
          codes[i] = SPACE
          inks[i] = 0
        }
      }
    }
  }
}

/* Shooting stars */

export type Cell = readonly [col: number, row: number]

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
 * A shooting star: 8 to 11 frames, stepping whole cells, with a tail of 5 to 9 cells. It stays inside
 * columns 0 to `cols` and rows `top` to `bottom` (exclusive), tail included; null when that part of the
 * sky is too small.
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
