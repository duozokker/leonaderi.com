/**
 * The night above the sheet. The crown sits on its lower edge; above it the axis goes on as a thread of
 * letters into the core of a galaxy made of words, and a few of the crown's rays go on as lines of words too.
 * Stars, one of which changes now and then, a rare shooting star, a rocket that rises once,
 * and after dark the moon in tonight's phase.
 *
 * The crown, the rays and the rocket are drawn as tone like everything else on the sheet. The words are set
 * afterwards (`rewrite`) into the cells the tone left empty, and `veil` dims them to three greys.
 */

import type { Env, Scene } from '../ascii/types.ts'
import { type CellRect, type Field, hash2, makeField, meteor, meteorTail, renderField } from './galaxy.ts'
import { type G, clamp, ink, mod } from './ink.ts'
import { HEIGHT, type Sheet, TEXT, drawCrown, risingRays, sheet } from './sheet.ts'
import { SKY_WORDS } from './words.ts'

const SPACE = 32
/** Seconds added to the clock, so that the still shows the arms at a good moment. */
const EPOCH = 42

const state = {
  /** `env.t` when the scene was first seen in motion: the rocket counts from here. */
  arrived: null as number | null,
}

/** Forgets the rocket's flight: for tests. */
export function resetSky(): void {
  state.arrived = null
}

/* The galaxy */

type Layout = { field: Field; s: Sheet; cols: number; rows: number; cw: number; ch: number }

let layoutKey = ''
let layout: Layout | null = null

function layoutFor(env: Env, cols: number, rows: number): Layout {
  const key = `${cols}:${rows}:${env.w}:${env.h}:${env.cell}:${env.narrow}`
  if (layout && key === layoutKey) return layout
  const s = sheet('sky', env)
  const cw = env.cell
  const ch = env.cell * 2
  const quiet: CellRect[] = []
  if (s.zone) {
    quiet.push({
      col: Math.floor(s.zone.x / cw),
      row: Math.floor(s.zone.y / ch),
      cols: Math.ceil(s.zone.w / cw) + 2,
      rows: Math.ceil(s.zone.h / ch),
    })
  }
  const field = makeField({
    cols,
    rows,
    cw,
    ch,
    cx: Math.floor(s.axis / cw) * cw + cw / 2,
    cy: Math.round((env.h * (env.narrow ? 0.3 : 0.34)) / ch) * ch + ch / 2,
    q: env.narrow ? 0.62 : 0.5,
    scale: env.narrow ? env.w * 0.3 : Math.min(env.w * 0.13, 240),
    fade: [0.5, 0.86],
    quiet,
    // on the strip the rings would cross every row at a slant: there the words stand in rows, each one whole
    level: env.narrow,
    light: env.narrow ? STRIP_LIGHT : undefined,
  })
  layout = { field, s, cols, rows, cw, ch }
  layoutKey = key
  return layout
}

/** On the strip the galaxy is dimmer: whole words fill a narrow field quickly, and it should stay a sky. */
const STRIP_LIGHT = [0.3, 0.55] as const

/** The words as one long line, for the rays. */
const LINE = SKY_WORDS.join('  ') + '  '
/** What rises on the axis: the signs and the years, nothing that could be misread one letter under another. */
const THREAD = 'Mz Da Be 2020 2021 2025 Sb Ar A2 Md Tr Pb Ba Ks Sv 2026 '
/** The crown's burst keeps this much night to itself, in radii of its seal. */
const BURST = 5

type Frame = { key: string; cols: number; rows: number; codes: Uint8Array; inks: Uint8Array }
let frame: Frame | null = null

function put(f: Frame, col: number, row: number, code: number, level: number): void {
  if (col < 0 || col >= f.cols || row < 0 || row >= f.rows) return
  const i = row * f.cols + col
  f.codes[i] = code
  f.inks[i] = level
}

/** Takes out whatever is set in the cells beside `col` and in it, each to the end of its word. */
function clearWord(f: Frame, col: number, row: number): void {
  const at = (c: number): number => row * f.cols + c
  const set = (c: number): boolean => c >= 0 && c < f.cols && f.inks[at(c)] > 0 && f.codes[at(c)] !== SPACE
  for (const [from, step] of [[col, -1], [col + 1, 1]] as const) {
    for (let c = from; set(c) || c === from || c === from + step; c += step) {
      if (c < 0 || c >= f.cols) break
      if (!set(c) && c !== from && c !== from + step) break
      f.codes[at(c)] = SPACE
      f.inks[at(c)] = 0
    }
  }
}

function compose(env: Env, cols: number, rows: number): Frame {
  const key = `${env.t}:${env.second}:${cols}:${rows}:${env.w}:${env.h}:${state.arrived ?? -1}:${env.night ? moonPhase(env.date).toFixed(3) : ''}`
  if (frame && frame.key === key) return frame
  const { field, s, cw, ch } = layoutFor(env, cols, rows)
  const n = cols * rows
  const f: Frame = frame && frame.codes.length === n ? frame : { key, cols, rows, codes: new Uint8Array(n), inks: new Uint8Array(n) }
  f.key = key
  f.cols = cols
  f.rows = rows
  const t = env.t + EPOCH
  renderField(field, t, f.codes, f.inks)

  // The crown's rays go on into the night as lines of words, thinner with distance.
  const reach = Math.hypot(env.w, env.h)
  const rising = risingRays()
  const from = s.crownR * BURST
  // (Not on the strip: at that width a slanted line of words is letters strewn about.)
  for (let k = 0; k < (env.narrow ? 0 : rising.length); k++) {
    const phi = rising[k]
    const sin = Math.sin(phi)
    const cos = Math.cos(phi)
    const stride = Math.min(cw / Math.max(1e-6, Math.abs(sin)), ch / Math.max(1e-6, Math.abs(cos)))
    const drift = Math.floor(t * (0.5 + 0.4 * hash2(k, 5)))
    const offset = Math.floor(hash2(k, 6) * LINE.length)
    // Read from left to right, whichever way the ray points.
    const way = sin < 0 ? -1 : 1
    for (let i = 0, d = from; d < reach; i++, d += stride) {
      const col = Math.floor((s.axis + sin * d) / cw)
      const row = Math.floor((s.crownY + cos * d) / ch)
      if (row < 0 || col < 0 || col >= cols) break
      const index = way * (i - drift)
      const code = LINE.charCodeAt(mod(index + offset, LINE.length))
      if (code === SPACE) continue
      const share = (d - from) / (reach * 0.6)
      // Whole stretches fall out, more of them far from the crown.
      if (hash2(k * 131 + Math.floor(index / 6), 7) < 0.1 + share * 0.85) continue
      const j = row * cols + col
      if (field.core[j] + field.disc[j] > 0.45 || f.inks[j] === 3) continue
      put(f, col, row, code, share < 0.3 ? 2 : 1)
    }
  }

  // Nothing is set into the crown's burst or over the rocket.
  const burst = s.crownR * BURST
  for (let row = Math.max(0, Math.floor((s.crownY - burst) / ch)); row < rows; row++) {
    const dy = (row + 0.5) * ch - s.crownY
    const half = Math.sqrt(Math.max(0, burst * burst - dy * dy))
    const to = Math.min(cols - 1, Math.floor((s.axis + half) / cw))
    for (let col = Math.max(0, Math.ceil((s.axis - half) / cw)); col <= to; col++) f.inks[row * cols + col] = 0
  }
  const r = rocket(env, s)
  if (r) {
    const to = Math.min(cols - 1, Math.ceil((r.x + r.w / 2) / cw))
    for (let row = Math.max(0, Math.floor(r.top / ch) - 1); row < rows; row++) {
      for (let col = Math.max(0, Math.floor((r.x - r.w / 2) / cw) - 1); col <= to; col++) f.inks[row * cols + col] = 0
    }
  }

  if (env.night) {
    const m = moonAt(env)
    for (let row = Math.max(0, Math.floor((m.y - m.r) / ch) - 1); row <= Math.min(rows - 1, Math.floor((m.y + m.r) / ch) + 1); row++) {
      for (let col = Math.max(0, Math.floor((m.x - m.r) / cw) - 2); col <= Math.min(cols - 1, Math.floor((m.x + m.r) / cw) + 2); col++) f.inks[row * cols + col] = 0
    }
  }

  // The axis goes on as a thread of signs and years rising into the core.
  const column = Math.floor(s.axis / cw)
  const top = Math.floor(field.shape.cy / ch)
  const bottom = Math.floor((s.crownY - s.crownR * 1.3) / ch)
  const rise = Math.floor(t * 1.5)
  for (let row = top; row <= bottom; row++) {
    // Among whole words the thread keeps a clear cell on either side: a word that would touch it is not set.
    if (env.narrow) clearWord(f, column, row)
    const code = THREAD.charCodeAt(mod(row + rise, THREAD.length))
    const near = (row - top) / Math.max(1, bottom - top)
    if (code === SPACE) {
      put(f, column, row, SPACE, 0)
      continue
    }
    put(f, column, row, code, near > 0.3 ? 3 : 2)
  }

  // One star at a time changes its mark for a moment.
  if (field.loose.length > 0) {
    const slot = Math.floor(t / 2.6)
    const phase = t / 2.6 - slot
    if (phase < 0.36) {
      const i = field.loose[Math.floor(hash2(slot, 11) * field.loose.length)]
      f.codes[i] = phase > 0.1 && phase < 0.26 ? 42 : 43
      f.inks[i] = 3
    }
  }

  // A shooting star, rarely.
  const slot = Math.floor(t / 31)
  if (hash2(slot, 21) < 0.62) {
    const begin = slot * 31 + 5 + hash2(slot, 22) * 20
    const at = Math.floor((t - begin) * 12)
    const m = at >= 0 ? meteor(slot + 77, cols, 1, Math.floor(rows * 0.6)) : null
    if (m && at < m.heads.length + 2) {
      const tail = meteorTail(m, at)
      for (let i = tail.length - 1; i >= 0; i--) put(f, tail[i][0], tail[i][1], i < 2 ? 61 : i < 5 ? 45 : 46, i < 2 ? 3 : i < 5 ? 2 : 1)
      if (at < m.heads.length) put(f, m.heads[at][0], m.heads[at][1], 42, 3)
    }
  }
  frame = f
  return f
}

/* The rocket */

type Rocket = { x: number; top: number; w: number; h: number; burn: number }

/** Size of the rocket plate in pixels. */
const ROCKET = { w: 72, h: 391 }

function rocket(env: Env, s: Sheet): Rocket | null {
  // Not on the strip: there is no ground beside the crown that its rays leave free, and it would stand in them.
  if (env.narrow) return null
  const h = clamp(env.h * 0.5, 300, 500)
  const w = (h * ROCKET.w) / ROCKET.h
  const x = (TEXT.wide + 28 + s.axis - s.crownR * 4.4) / 2
  const since = state.arrived === null || env.still ? 0 : env.t - state.arrived
  // It stands, then burns without moving, then climbs away.
  const burn = clamp((since - 2.2) / 1.3, 0, 1)
  const climb = Math.max(0, since - 3.5)
  const rise = 16 * climb * climb + 8 * climb
  const top = env.h - h - 3 - rise
  if (top + h * 1.8 < 0) return null
  return { x, top, w, h, burn }
}

function drawRocket(g: G, env: Env, r: Rocket): void {
  const image = env.plates.rocket
  if (r.burn > 0) {
    // The plume: three tapering tongues, the outer ones paler.
    const flicker = 0.86 + 0.14 * hash2(Math.floor(env.t * 9), 3)
    const length = r.h * (0.16 + 0.5 * r.burn) * flicker
    const y = r.top + r.h - 2
    for (const [share, tone] of [[1, 0.3], [0.72, 0.55], [0.42, 0.95]] as const) {
      g.beginPath()
      g.moveTo(r.x - r.w * 0.34 * share, y)
      g.lineTo(r.x, y + length * share)
      g.lineTo(r.x + r.w * 0.34 * share, y)
      g.closePath()
      g.fillStyle = ink(tone)
      g.fill()
    }
  }
  if (image) {
    g.save()
    g.imageSmoothingEnabled = true
    g.imageSmoothingQuality = 'high'
    g.drawImage(image, r.x - r.w / 2, r.top, r.w, r.h)
    g.restore()
  }
}

/* The moon */

/** The share of the moon's cycle that has passed at `date`: 0 is new, 0.5 full. */
export function moonPhase(date: Date): number {
  const cycle = 29.530588853 * 86400000
  return mod((date.getTime() - Date.UTC(2000, 0, 6, 18, 14)) / cycle, 1)
}

function moonAt(env: Env): { x: number; y: number; r: number } {
  return env.narrow ? { x: env.w * 0.82, y: env.h * 0.09, r: 20 } : { x: env.w * 0.86, y: env.h * 0.16, r: 27 }
}

/** The lit part of the moon, as it stands over Berlin: waxing it is lit from the right. */
function drawMoon(g: G, env: Env): void {
  const phase = moonPhase(env.date)
  const waxing = phase < 0.5
  // 1 at new moon, -1 at full: how far the edge of the shadow bulges into the lit half.
  const bulge = Math.cos(phase * Math.PI * 2)
  if (bulge > 0.96) return
  const { x, y, r } = moonAt(env)
  const side = waxing ? 1 : -1
  g.beginPath()
  const n = 24
  for (let i = 0; i <= n; i++) {
    const a = -Math.PI / 2 + (i / n) * Math.PI
    const px = x + side * Math.cos(a) * r
    if (i === 0) g.moveTo(px, y + Math.sin(a) * r)
    else g.lineTo(px, y + Math.sin(a) * r)
  }
  for (let i = n; i >= 0; i--) {
    const a = -Math.PI / 2 + (i / n) * Math.PI
    g.lineTo(x + side * Math.cos(a) * r * bulge, y + Math.sin(a) * r)
  }
  g.closePath()
  g.fillStyle = ink(1)
  g.fill()
}

/* The scene */

export const sky: Scene = {
  id: 'sky',
  plates: ['rocket'],
  cell: 5,
  dark: true,
  fps: 12,
  height: HEIGHT.sky,
  draw(g, env) {
    const s = sheet('sky', env)
    drawCrown(g, s, 1.45)
    if (env.night) drawMoon(g, env)
    const r = rocket(env, s)
    if (r) drawRocket(g, env, r)
  },
  rewrite(rows, env) {
    if (rows.length === 0) return
    const cols = rows[0].length
    const f = compose(env, cols, rows.length)
    const line = new Uint16Array(cols)
    for (let row = 0; row < rows.length; row++) {
      const text = rows[row]
      let changed = false
      for (let col = 0, i = row * cols; col < cols; col++, i++) {
        const code = text.charCodeAt(col)
        line[col] = code
        // Only into cells the drawing left empty.
        if (code !== SPACE) {
          f.inks[i] = 3
          continue
        }
        if (f.inks[i]) {
          line[col] = f.codes[i]
          changed = true
        }
      }
      if (changed) rows[row] = String.fromCharCode.apply(null, line as unknown as number[])
    }
  },
  veil(g, env) {
    const cw = env.cell
    const ch = env.cell * 2
    const cols = frame && frame.key.startsWith(`${env.t}:${env.second}:`) ? frame.cols : Math.ceil(env.w / cw)
    const rows = frame && frame.cols === cols ? frame.rows : Math.ceil(env.h / ch)
    const f = compose(env, cols, rows)
    // Two dimmer greys; the brightest letters and everything drawn stay at full ink.
    for (const [level, alpha] of [[1, 0.7], [2, 0.42]] as const) {
      g.beginPath()
      for (let row = 0; row < rows; row++) {
        for (let col = 0, i = row * cols; col < cols; col++, i++) {
          if (f.inks[i] !== level) continue
          let end = col + 1
          while (end < cols && f.inks[i + end - col] === level) end++
          g.rect(col * cw, row * ch, (end - col) * cw, ch)
          i += end - col - 1
          col = end - 1
        }
      }
      g.fillStyle = ink(alpha)
      g.fill()
    }
  },
  step(env) {
    // The rocket's count begins when the sky is first seen in motion. It makes no sound.
    if (!env.still && state.arrived === null) state.arrived = env.t
  },
}
