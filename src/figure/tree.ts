/**
 * The tree the whole sheet is: an old one, upside down as in the engravings, with its roots in the night.
 * A seal on the edge of the night wears a small crown; bare roots rise from it; the trunk runs down the sheet
 * through three seals, and at each seal two boughs leave it and carry an empty ring; the great circle is its
 * foot. It is old: pieces are eaten out of it, it is split in places, one bough is broken. The damage is
 * fixed to the sheet, densest at the top, where the tree is oldest, and gone at the great circle.
 */

import type { Env } from '../ascii/types.ts'
import { type G, PAPER, TAU, clamp, hash, ink, ring, smooth } from './ink.ts'
import type { Rect, Sheet } from './sheet.ts'

/* Damage */

/** How old the sheet is at height `y` of the scene: 1 at the crown and above, falling to nothing at the great circle. */
export function age(s: Sheet, y: number): number {
  const depth = s.circle.y - s.circle.r - s.crownY
  return 1 - smooth(0, Math.max(1, depth), y - s.crownY)
}

/** Adds an irregular spot to the current path. */
function spot(g: G, x: number, y: number, r: number, seed: number): void {
  const n = 7
  for (let k = 0; k < n; k++) {
    const a = ((k + 0.6 * hash(seed, k)) / n) * TAU
    const d = r * (0.5 + 0.75 * hash(seed, k + 20))
    if (k === 0) g.moveTo(x + Math.cos(a) * d, y + Math.sin(a) * d)
    else g.lineTo(x + Math.cos(a) * d, y + Math.sin(a) * d)
  }
  g.closePath()
}

/** Adds a nest of spots around a point to the current path: a place where the ink has come away. */
function nest(g: G, x: number, y: number, spread: number, size: number, seed: number): void {
  const count = 4 + Math.floor(hash(seed, 1) * 6)
  for (let k = 0; k < count; k++) {
    const a = hash(seed, k * 3 + 2) * TAU
    const d = spread * Math.sqrt(hash(seed, k * 3 + 3))
    spot(g, x + Math.cos(a) * d, y + Math.sin(a) * d * 1.3, size * (0.35 + 0.65 * hash(seed, k * 3 + 4)), seed * 31 + k)
  }
}

/** A crack: a jagged line of paper from one point to another, with one branch. It shows wherever it crosses ink. */
function crack(g: G, x0: number, y0: number, x1: number, y1: number, seed: number, width = 3.4): void {
  const length = Math.hypot(x1 - x0, y1 - y0)
  const n = Math.max(3, Math.round(length / 24))
  const nx = -(y1 - y0) / length
  const ny = (x1 - x0) / length
  g.beginPath()
  g.moveTo(x0, y0)
  let bx = x0
  let by = y0
  for (let i = 1; i <= n; i++) {
    const u = i / n
    const off = (hash(seed, i) - 0.5) * 20 * Math.sin(u * Math.PI)
    const x = x0 + (x1 - x0) * u + nx * off
    const y = y0 + (y1 - y0) * u + ny * off
    g.lineTo(x, y)
    if (i === Math.floor(n * 0.45)) {
      bx = x
      by = y
    }
  }
  // The branch.
  const turn = hash(seed, 90) < 0.5 ? -0.6 : 0.6
  const dx = (x1 - x0) * Math.cos(turn) - (y1 - y0) * Math.sin(turn)
  const dy = (x1 - x0) * Math.sin(turn) + (y1 - y0) * Math.cos(turn)
  g.moveTo(bx, by)
  g.lineTo(bx + dx * 0.14 + nx * 5, by + dy * 0.14 + ny * 5)
  g.lineTo(bx + dx * 0.3, by + dy * 0.3)
  g.lineWidth = width
  g.lineJoin = 'miter'
  g.lineCap = 'butt'
  g.strokeStyle = PAPER
  g.stroke()
}

/**
 * Ruins what stands inside `at`: nests of missing ink on a fixed grid of the sheet, and cracks from top to
 * bottom. `amount` is 0 to 1; the age of the sheet at that height is taken into account as well.
 */
export function ruin(g: G, s: Sheet, at: Rect, seed: number, amount = 1, cracks = 2): void {
  const step = 118
  g.beginPath()
  const j0 = Math.floor((at.y - s.crownY) / step)
  const j1 = Math.ceil((at.y + at.h - s.crownY) / step)
  for (let j = j0; j < j1; j++) {
    for (let i = Math.floor(at.x / step); i < Math.ceil((at.x + at.w) / step); i++) {
      const y = s.crownY + (j + hash(i, j * 7 + 1)) * step
      const chance = amount * (0.3 + 0.55 * age(s, y))
      if (hash(i * 13 + seed, j) > chance) continue
      const x = (i + hash(i, j * 7 + 2)) * step
      if (x < at.x || x > at.x + at.w || y < at.y || y > at.y + at.h) continue
      nest(g, x, y, 18 + 34 * hash(i, j * 7 + 3), 6 + 12 * hash(i, j * 7 + 4), i * 977 + j)
    }
  }
  g.fillStyle = PAPER
  g.fill()
  for (let k = 0; k < cracks; k++) {
    const x0 = at.x + at.w * (0.12 + 0.76 * hash(seed, k * 5 + 40))
    const lean = (hash(seed, k * 5 + 41) - 0.5) * at.w * 0.5
    const from = at.y + at.h * (0.02 + 0.2 * hash(seed, k * 5 + 42))
    const to = at.y + at.h * (0.75 + 0.25 * hash(seed, k * 5 + 43))
    crack(g, x0, from, x0 + lean, to, seed * 17 + k)
  }
}

/* The trunk */

/** How far the trunk leans off the axis at distance `u` below the crown, before pinning. */
function lean(u: number): number {
  return Math.sin(u / 173 + 1.3) * 0.6 + Math.sin(u / 67 + 0.4) * 0.4
}

function breath(u: number): number {
  return 1 + 0.2 * Math.sin(u / 97 + 2.1) + 0.11 * Math.sin(u / 37 + 0.7) + 0.07 * Math.sin(u / 13 + 1.9)
}

/**
 * The trunk between `y0` and `y1` (scene coordinates): one heavy stroke, never quite straight and never of
 * one width, stout where it leaves the crown. `pins` are heights where it must sit exactly on the axis
 * (seals, the crown, the root); `girth` makes it slimmer or stouter along the way. It is worn: pieces are
 * missing from its sides and it is split along its middle in places, more so near the crown.
 */
export function drawTrunk(g: G, s: Sheet, y0: number, y1: number, pins: readonly number[] = [], girth: (y: number) => number = () => 1): void {
  if (y1 - y0 < 4) return
  const sway = s.trunk * 0.5
  const step = 8
  const n = Math.max(2, Math.ceil((y1 - y0) / step))
  const centre = (y: number): number => {
    let free = 1
    for (const p of pins) free = Math.min(free, smooth(10, 120, Math.abs(y - p)))
    return s.axis + lean(y - s.crownY) * sway * free
  }
  g.beginPath()
  const right: [number, number][] = []
  for (let i = 0; i <= n; i++) {
    const y = y0 + ((y1 - y0) * i) / n
    const u = y - s.crownY
    const flare = 1 + 0.95 * (1 - smooth(s.crownR * 0.8, s.crownR * 5.5, u))
    const half = s.trunk * breath(u) * girth(y) * flare
    const x = centre(y)
    if (i === 0) g.moveTo(x - half, y)
    else g.lineTo(x - half, y)
    right.push([x + half, y])
  }
  for (let i = n; i >= 0; i--) g.lineTo(right[i][0], right[i][1])
  g.closePath()
  g.fillStyle = ink(1)
  g.fill()

  // Wear, fixed to the sheet: it runs on across the seams between the scenes.
  const slot = 132
  g.beginPath()
  for (let k = Math.floor((y0 - s.crownY) / slot); k <= Math.floor((y1 - s.crownY) / slot); k++) {
    const y = s.crownY + (k + 0.15 + 0.7 * hash(k, 71)) * slot
    if (y < y0 || y > y1) continue
    const old = age(s, y)
    const wide = s.trunk * girth(y)
    if (hash(k, 72) < 0.3 + 0.6 * old) {
      // A piece out of one side.
      const side = hash(k, 73) < 0.5 ? -1 : 1
      nest(g, centre(y) + side * wide * (0.7 + 0.5 * hash(k, 74)), y, wide * 0.9, wide * (0.3 + 0.5 * old), k * 53 + 7)
    }
    if (hash(k, 75) < 0.15 + 0.45 * old) {
      // A split along the middle.
      const from = y + slot * 0.2
      const length = 50 + 120 * hash(k, 76)
      const off = (hash(k, 77) - 0.5) * wide * 0.7
      const w = Math.max(1.6, wide * 0.17)
      g.moveTo(centre(from) + off, from)
      g.lineTo(centre(from + length * 0.5) + off + w, from + length * 0.5)
      g.lineTo(centre(from + length) + off * 0.6, from + length)
      g.lineTo(centre(from + length * 0.5) + off - w, from + length * 0.5)
      g.closePath()
    }
  }
  g.fillStyle = PAPER
  g.fill()
}

/** A seal on the trunk: a double ring with a clear middle for its symbol. */
export function drawSeal(g: G, x: number, y: number, r: number): void {
  g.beginPath()
  g.arc(x, y, r + 1, 0, TAU)
  g.fillStyle = PAPER
  g.fill()
  ring(g, x, y, r, Math.max(3.6, r * 0.15))
  ring(g, x, y, r * 0.72, Math.max(2.6, r * 0.065))
}

/* The boughs */

export type Bough = {
  readonly side: -1 | 1
  /** Degrees above the horizontal, and length as a share of the window's width. */
  readonly rise: number
  readonly reach: number
  /** What is left of it: whole, or broken off with its ring still in the air. */
  readonly state: 'whole' | 'broken'
  readonly seed: number
}

/** The boughs at each seal. No two alike, and the pairs are not quite symmetrical. */
export const BOUGHS: Record<'mainz' | 'darmstadt' | 'berlin', readonly Bough[]> = {
  mainz: [
    { side: -1, rise: 24, reach: 0.34, state: 'whole', seed: 11 },
    { side: 1, rise: 31, reach: 0.3, state: 'broken', seed: 12 },
  ],
  darmstadt: [
    { side: -1, rise: 41, reach: 0.3, state: 'whole', seed: 21 },
    { side: 1, rise: 35, reach: 0.34, state: 'whole', seed: 22 },
  ],
  berlin: [
    { side: -1, rise: 33, reach: 0.31, state: 'whole', seed: 31 },
    { side: 1, rise: 26, reach: 0.27, state: 'whole', seed: 32 },
  ],
}

type BoughShape = {
  /** Centre line and half width at steps along the bough. */
  x: number[]
  y: number[]
  half: number[]
  /** Unit vectors along and across it. */
  dx: number
  dy: number
  nx: number
  ny: number
  /** The ring it carries. */
  ring: { x: number; y: number; r: number }
}

const STEPS = 30

function shape(env: Env, s: Sheet, b: Bough, y: number, sealR: number): BoughShape {
  const a = (b.rise * Math.PI) / 180
  const dx = b.side * Math.cos(a)
  const dy = -Math.sin(a)
  // Across the bough, pointing up.
  const nx = -b.side * Math.sin(a)
  const ny = -Math.cos(a)
  const r = env.narrow ? sealR * 0.5 : sealR * 0.62
  // As long as it is meant to be, but inside the box.
  const room = b.side < 0 ? s.axis - 2 * r - 12 : env.w - s.axis - 2 * r - 12
  const length = Math.max(40, Math.min(b.reach * env.w * (env.narrow ? 1.2 : 1), room / Math.cos(a), (y - 2 * r - 10) / Math.sin(a)))
  const x0 = s.axis + dx * sealR * 0.7
  const y0 = y + dy * sealR * 0.7
  const out: BoughShape = { x: [], y: [], half: [], dx, dy, nx, ny, ring: { x: 0, y: 0, r } }
  const p1 = hash(b.seed, 1) * TAU
  const p2 = hash(b.seed, 2) * TAU
  const p3 = hash(b.seed, 3) * TAU
  const knot = 0.24 + 0.2 * hash(b.seed, 4)
  // Two knees where it changes its mind.
  const k1 = 0.22 + 0.16 * hash(b.seed, 5)
  const k2 = 0.58 + 0.16 * hash(b.seed, 6)
  const a1 = (hash(b.seed, 7) - 0.5) * 0.34
  const a2 = (hash(b.seed, 8) - 0.5) * 0.3
  for (let i = 0; i <= STEPS; i++) {
    const u = i / STEPS
    // It hangs a little, as a bough does, turns at its knees and wanders.
    const knees = (Math.max(0, u - k1) * a1 + Math.max(0, u - k2) * a2 - ((1 - k1) * a1 + (1 - k2) * a2) * u * u) * length
    const off = -Math.sin(u * Math.PI) * length * 0.018 + knees + (Math.sin(u * 7.3 + p1) * 3 + Math.sin(u * 17 + p2) * 1.6) * (0.25 + u) * (s.trunk / 11)
    out.x.push(x0 + dx * u * length + nx * off)
    out.y.push(y0 + dy * u * length + ny * off)
    const collar = 1 + 0.6 * (1 - smooth(0, 0.16, u))
    const gnarl = 1 + 0.17 * Math.sin(u * 11 + p3) + 0.09 * Math.sin(u * 29 + p1) + 0.45 * Math.exp(-(((u - knot) / 0.045) ** 2))
    out.half.push(s.trunk * (1.08 - 0.4 * u) * collar * gnarl)
  }
  out.ring.x = out.x[STEPS] + dx * r * 0.9
  out.ring.y = out.y[STEPS] + dy * r * 0.9
  return out
}

/** Fills the bough between two steps, with a ragged end where it is broken. */
function fillPiece(g: G, sh: BoughShape, from: number, to: number, ragged: readonly [boolean, boolean], seed: number, shift = 0): void {
  const { x, y, half, nx, ny, dx, dy } = sh
  const tooth = (i: number, k: number, way: number): void => {
    // Three splinters across the break.
    const h = half[i]
    for (let j = 0; j <= 3; j++) {
      const across = (k > 0 ? 1 - (j * 2) / 3 : -1 + (j * 2) / 3) * h
      const along = way * (j % 2 === 0 ? 2 : 9 + 9 * hash(seed, i * 7 + j)) * (h / 8)
      g.lineTo(x[i] + nx * across + dx * along, y[i] + ny * across + dy * along + shift)
    }
  }
  g.moveTo(x[from] + nx * half[from], y[from] + ny * half[from] + shift)
  for (let i = from + 1; i <= to; i++) g.lineTo(x[i] + nx * half[i], y[i] + ny * half[i] + shift)
  if (ragged[1]) tooth(to, 1, 1)
  for (let i = to; i >= from; i--) g.lineTo(x[i] - nx * half[i], y[i] - ny * half[i] + shift)
  if (ragged[0]) tooth(from, -1, -1)
  g.closePath()
}

/**
 * The boughs that leave the trunk at a seal (draw them before the seal). Each carries an empty ring; a broken
 * one has lost its middle, and its ring hangs where the bough used to hold it.
 */
export function drawBoughs(g: G, env: Env, s: Sheet, boughs: readonly Bough[], y: number, sealR: number): void {
  for (const b of boughs) {
    const sh = shape(env, s, b, y, sealR)
    g.beginPath()
    if (b.state === 'broken') {
      fillPiece(g, sh, 0, Math.round(STEPS * 0.5), [false, true], b.seed)
      fillPiece(g, sh, Math.round(STEPS * 0.6), Math.round(STEPS * 0.67), [true, true], b.seed + 1, 5)
      fillPiece(g, sh, Math.round(STEPS * 0.9), STEPS, [true, false], b.seed + 2, 2)
    } else {
      fillPiece(g, sh, 0, STEPS, [false, false], b.seed)
    }
    g.fillStyle = ink(1)
    g.fill()

    // Wear.
    const old = age(s, y)
    g.beginPath()
    for (let k = 0; k < 4; k++) {
      if (hash(b.seed, k + 50) > 0.35 + 0.55 * old) continue
      const i = Math.round(STEPS * (0.14 + 0.2 * k + 0.12 * hash(b.seed, k + 54)))
      if (i >= STEPS) continue
      const side = hash(b.seed, k + 58) < 0.5 ? -1 : 1
      nest(g, sh.x[i] + sh.nx * side * sh.half[i] * 0.9, sh.y[i] + sh.ny * side * sh.half[i] * 0.9, sh.half[i], sh.half[i] * (0.35 + 0.45 * old), b.seed * 97 + k)
    }
    g.fillStyle = PAPER
    g.fill()

    // The ring.
    const c = sh.ring
    g.beginPath()
    g.arc(c.x, c.y, c.r + 1, 0, TAU)
    g.fillStyle = PAPER
    g.fill()
    const width = Math.max(4, c.r * 0.3)
    if (b.state === 'broken') {
      // Open on the side the bough came from.
      const back = Math.atan2(-sh.dy, -sh.dx)
      ring(g, c.x, c.y, c.r, width, 1, back + 0.55, back + TAU - 0.9)
    } else {
      ring(g, c.x, c.y, c.r, width)
    }
  }
}

/* The crown and the roots */

/** Lengths of the crown's points, as shares of the longest: no two neighbours alike. */
const POINTS = [1, 0.36, 0.62, 0.3, 0.8, 0.34, 0.55, 0.4, 0.92, 0.3, 0.6, 0.38]
const POINT_COUNT = 24
/** Points the crown has lost. */
const LOST = [4, 11, 17, 21]

/**
 * The seal on the edge of the night with its crown of points. Both halves are drawn; the scene's box cuts it
 * at the edge, so the sky shows the upper half and the scene below it the lower one. `fat` widens the points
 * for the sky, whose characters are larger.
 */
export function drawCrown(g: G, s: Sheet, fat = 1): void {
  const { axis: x, crownY: y, crownR: r } = s
  g.fillStyle = ink(1)
  g.beginPath()
  for (let i = 0; i < POINT_COUNT; i++) {
    // The point that would point straight down is the trunk; a few have broken off, down to a stump.
    if (i === 0) continue
    const a = (i / POINT_COUNT) * TAU + TAU / 4
    const whole = r * (0.34 + 1.05 * POINTS[(i * 5) % POINTS.length] * (0.86 + 0.28 * hash(i, 9)))
    const length = LOST.includes(i) ? r * 0.16 : whole
    const half = r * 0.115 * fat
    const tip = LOST.includes(i) ? half * 0.8 : r * 0.02 * fat
    const cos = Math.cos(a)
    const sin = Math.sin(a)
    const base = r * 1.2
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
  ring(g, x, y, r, r * 0.11 * Math.sqrt(fat))
  ring(g, x, y, r * 0.72, Math.max(2.8, r * 0.05) * fat)
  g.beginPath()
  g.arc(x, y, r * 0.26, 0, TAU)
  g.fillStyle = ink(1)
  g.fill()
}

/** A root: its centre line and half width, from the crown outwards. */
export type Root = { readonly x: number[]; readonly y: number[]; readonly half: number[]; readonly angle: number; readonly fork: boolean }

/** The roots: degrees from straight up (positive to the right), length and girth as shares, and where each forks. */
const ROOTS: readonly (readonly [angle: number, length: number, girth: number, fork: number])[] = [
  [-80, 0.5, 0.7, 0],
  [-57, 0.9, 1, 0.5],
  [-33, 0.66, 0.85, 0.62],
  [-11, 0.46, 0.7, 0],
  [13, 0.8, 1, 0.48],
  [36, 1, 0.95, 0.56],
  [60, 0.62, 0.85, 0.5],
  [82, 0.44, 0.7, 0],
]

let rootKey = ''
let rootCache: Root[] = []

function root(x0: number, y0: number, angle: number, length: number, base: number, tip: number, seed: number, fork = false): Root {
  const dx = Math.sin(angle)
  const dy = -Math.cos(angle)
  const out: Root = { x: [], y: [], half: [], angle, fork }
  const p1 = hash(seed, 1) * TAU
  const p2 = hash(seed, 2) * TAU
  const f1 = 1.1 + 0.9 * hash(seed, 3)
  const f2 = 2.6 + 1.6 * hash(seed, 4)
  const n = Math.max(8, Math.round(length / 9))
  const k1 = 0.3 + 0.2 * hash(seed, 5)
  const a1 = (hash(seed, 6) - 0.5) * 0.5
  for (let i = 0; i <= n; i++) {
    const u = i / n
    // Bare roots wander more the farther they get, and turn once at a knee.
    const off =
      (Math.sin(u * TAU * f1 + p1) * 0.06 + Math.sin(u * TAU * f2 + p2) * 0.028) * length * Math.pow(u, 0.8) + Math.max(0, u - k1) * a1 * length
    out.x.push(x0 + dx * u * length - dy * off)
    out.y.push(y0 + dy * u * length + dx * off)
    out.half.push(base * Math.pow(1 - u, 0.8) * (1 + 0.16 * Math.sin(u * 23 + p1) + 0.3 * Math.exp(-(((u - k1) / 0.05) ** 2))) + tip)
  }
  return out
}

/** The roots above the crown, in the coordinates of the sky. They are the same for every frame. */
export function roots(env: Env, s: Sheet): Root[] {
  const key = `${env.w}:${env.h}:${env.narrow}`
  if (key === rootKey) return rootCache
  const r = s.crownR
  const most = env.narrow ? Math.min(env.h * 0.36, env.w * 0.7) : Math.min(env.h * 0.52, 480)
  const out: Root[] = []
  ROOTS.forEach(([degrees, share, girth, fork], k) => {
    const angle = (degrees * Math.PI) / 180
    const length = most * share
    const base = r * 0.25 * girth
    const main = root(s.axis + Math.sin(angle) * r * 0.9, s.crownY - Math.cos(angle) * r * 0.9, angle, length, base, 1.6, k * 9 + 1)
    out.push(main)
    if (fork > 0) {
      const i = Math.round((main.x.length - 1) * fork)
      const turn = (k % 2 === 0 ? 1 : -1) * (0.42 + 0.2 * hash(k, 8))
      out.push(root(main.x[i], main.y[i], angle + turn, length * (0.34 + 0.2 * hash(k, 9)), main.half[i] * 0.85, 1.4, k * 9 + 5, true))
    }
  })
  rootKey = key
  rootCache = out
  return out
}

/** Draws the roots, worn like the rest. */
export function drawRoots(g: G, env: Env, s: Sheet): void {
  const all = roots(env, s)
  g.beginPath()
  for (const t of all) {
    const n = t.x.length - 1
    const normal = (i: number): [number, number] => {
      const a = Math.max(0, i - 1)
      const b = Math.min(n, i + 1)
      const dx = t.x[b] - t.x[a]
      const dy = t.y[b] - t.y[a]
      const d = Math.hypot(dx, dy) || 1
      return [-dy / d, dx / d]
    }
    for (let i = 0; i <= n; i++) {
      const [nx, ny] = normal(i)
      if (i === 0) g.moveTo(t.x[i] + nx * t.half[i], t.y[i] + ny * t.half[i])
      else g.lineTo(t.x[i] + nx * t.half[i], t.y[i] + ny * t.half[i])
    }
    for (let i = n; i >= 0; i--) {
      const [nx, ny] = normal(i)
      g.lineTo(t.x[i] - nx * t.half[i], t.y[i] - ny * t.half[i])
    }
    g.closePath()
  }
  g.fillStyle = ink(1)
  g.fill()
  // Wear: the roots are the oldest part.
  g.beginPath()
  all.forEach((t, k) => {
    const n = t.x.length - 1
    for (let j = 0; j < 3; j++) {
      if (hash(k, j + 30) > 0.7) continue
      const i = Math.round(n * (0.12 + 0.24 * j + 0.14 * hash(k, j + 33)))
      nest(g, t.x[i] + (hash(k, j + 36) - 0.5) * t.half[i] * 2, t.y[i], t.half[i] * 1.1, clamp(t.half[i] * 0.7, 3, 9), k * 41 + j)
    }
  })
  g.fillStyle = PAPER
  g.fill()
}
