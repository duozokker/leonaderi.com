/**
 * The night above the sheet. The crown sits on its lower edge and the roots of the tree rise from it; where
 * a root ends it goes on as a line of words, and the axis goes on as a thread of signs into the core of a
 * galaxy made of words. Stars, one of which changes now and then, a rare shooting star, and a rocket that
 * rises once.
 *
 * The crown, the roots and the rocket are drawn as tone like everything else on the sheet. The words are set
 * afterwards (`rewrite`) into the cells the tone left empty, and `veil` dims them to three greys.
 */

import type { Env, Scene } from '../ascii/types.ts'
import { type CellRect, type Field, hash2, makeField, meteor, meteorTail, renderField } from './galaxy.ts'
import { type G, PAPER, TAU, clamp, ink, mod } from './ink.ts'
import { HEIGHT, type Sheet, TEXT, sheet } from './sheet.ts'
import { drawCrown, drawRoots, roots } from './tree.ts'
import { SKY_WORDS } from './words.ts'

const SPACE = 32
/** Seconds added to the clock, so that the still shows the arms at a good moment. */
const EPOCH = 42

const state = {
  /** `env.t` when the scene was first seen in motion: the rocket counts from here. */
  arrived: null as number | null,
  ignited: false,
  sounds: [] as string[],
  /** A star that was touched: its cell and when. */
  touched: null as { cell: number; at: number } | null,
}

/** Forgets the rocket's flight and any touched star: for tests. */
export function resetSky(): void {
  state.arrived = null
  state.ignited = false
  state.sounds = []
  state.touched = null
}

/* The galaxy */

type Layout = { field: Field; s: Sheet; cols: number; rows: number; cw: number; ch: number; /** Cells the tree stands in. */ cover: Uint8Array }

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
  })
  // The cells the crown and the roots stand in: no word is set there and nothing is dimmed.
  const cover = new Uint8Array(cols * rows)
  const mark = (x: number, y: number, r: number): void => {
    for (let row = Math.max(0, Math.floor((y - r) / ch)); row <= Math.min(rows - 1, Math.floor((y + r) / ch)); row++) {
      for (let col = Math.max(0, Math.floor((x - r) / cw)); col <= Math.min(cols - 1, Math.floor((x + r) / cw)); col++) cover[row * cols + col] = 1
    }
  }
  mark(s.axis, s.crownY, s.crownR * BURST)
  for (const t of roots(env, s)) for (let i = 0; i < t.x.length; i++) mark(t.x[i], t.y[i], t.half[i] + cw)
  layout = { field, s, cols, rows, cw, ch, cover }
  layoutKey = key
  return layout
}

/** The words as one long line, for the rays. */
const LINE = SKY_WORDS.join('  ') + '  '
/** What rises on the axis: the signs and the years, nothing that could be misread one letter under another. */
const THREAD = 'Mz Da Be 2020 2021 2025 Sb Ar A2 Md Tr Pb Ba Ks Sv 2026 '
/** The crown keeps this much night to itself, in radii of its seal. */
const BURST = 2.9

type Frame = { key: string; cols: number; rows: number; codes: Uint8Array; inks: Uint8Array }
let frame: Frame | null = null

function put(f: Frame, col: number, row: number, code: number, level: number): void {
  if (col < 0 || col >= f.cols || row < 0 || row >= f.rows) return
  const i = row * f.cols + col
  f.codes[i] = code
  f.inks[i] = level
}

function compose(env: Env, cols: number, rows: number): Frame {
  const key = `${env.t}:${env.second}:${cols}:${rows}:${env.w}:${env.h}:${state.touched?.cell ?? -1}:${state.arrived ?? -1}`
  if (frame && frame.key === key) return frame
  const { field, s, cw, ch } = layoutFor(env, cols, rows)
  const n = cols * rows
  const f: Frame = frame && frame.codes.length === n ? frame : { key, cols, rows, codes: new Uint8Array(n), inks: new Uint8Array(n) }
  f.key = key
  f.cols = cols
  f.rows = rows
  const t = env.t + EPOCH
  renderField(field, t, f.codes, f.inks)

  // Where a root ends it goes on as a line of words, thinner with distance.
  const { cover } = layoutFor(env, cols, rows)
  const reach = Math.hypot(env.w, env.h) * 0.55
  let k = 0
  for (const root of roots(env, s)) {
    if (root.fork) continue
    k++
    const last = root.x.length - 1
    const sin = Math.sin(root.angle)
    const cos = -Math.cos(root.angle)
    const stride = Math.min(cw / Math.max(1e-6, Math.abs(sin)), ch / Math.max(1e-6, Math.abs(cos)))
    const drift = Math.floor(t * (0.5 + 0.4 * hash2(k, 5)))
    const offset = Math.floor(hash2(k, 6) * LINE.length)
    // Read from left to right, whichever way the root points.
    const way = sin < 0 ? -1 : 1
    for (let i = 0, d = 14; d < reach; i++, d += stride) {
      const col = Math.floor((root.x[last] + sin * d) / cw)
      const row = Math.floor((root.y[last] + cos * d) / ch)
      if (row < 0 || row >= rows || col < 0 || col >= cols) break
      const index = way * (i - drift)
      const code = LINE.charCodeAt(mod(index + offset, LINE.length))
      if (code === SPACE) continue
      const share = d / reach
      // Whole stretches fall out, more of them far from the root.
      if (hash2(k * 131 + Math.floor(index / 6), 7) < 0.08 + share * 0.9) continue
      const j = row * cols + col
      if (field.core[j] + field.disc[j] > 0.45 || f.inks[j] === 3) continue
      put(f, col, row, code, share < 0.3 ? 2 : 1)
    }
  }

  // Nothing is set into the tree or over the rocket.
  for (let i = 0; i < n; i++) if (cover[i]) f.inks[i] = 0
  const r = rocket(env, s)
  if (r) {
    const span = r.h * ROCKET_SPAN
    const to = Math.min(cols - 1, Math.ceil((r.x + span) / cw))
    for (let row = Math.max(0, Math.floor(r.top / ch) - 1); row < rows; row++) {
      for (let col = Math.max(0, Math.floor((r.x - span) / cw) - 1); col <= to; col++) f.inks[row * cols + col] = 0
    }
  }

  // The axis goes on as a thread of signs and years rising into the core.
  const column = Math.floor(s.axis / cw)
  const top = Math.floor(field.shape.cy / ch)
  const bottom = Math.floor((s.crownY - s.crownR * BURST) / ch) - 1
  const rise = Math.floor(t * 1.5)
  for (let row = top; row <= bottom; row++) {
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
    const touched = state.touched
    if (touched && env.t - touched.at < 1.4 && touched.cell < n) {
      const age = env.t - touched.at
      f.codes[touched.cell] = 42
      f.inks[touched.cell] = 3
      if (age < 0.5) {
        const col = touched.cell % cols
        const row = (touched.cell - col) / cols
        put(f, col - 1, row, 45, 2)
        put(f, col + 1, row, 45, 2)
      }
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

/** Where the rocket stands or flies: the tip of its nose, its height, and how hard it burns (0 to 1). */
type Rocket = { x: number; top: number; h: number; burn: number }

/** Half the width of the rocket over its fins, as a share of its height. */
const ROCKET_SPAN = 0.2

function rocket(env: Env, s: Sheet): Rocket | null {
  const h = env.narrow ? clamp(env.h * 0.3, 150, 250) : clamp(env.h * 0.4, 250, 380)
  // Left of the roots, under the text.
  const x = env.narrow ? Math.max(h * 0.26, env.w * 0.14) : Math.min(Math.round(TEXT.wide * 0.72), s.axis - 520)
  const since = state.arrived === null || env.still ? 0 : env.t - state.arrived
  // It stands, then burns without moving, then climbs away.
  const burn = clamp((since - 2.2) / 1.3, 0, 1)
  const climb = Math.max(0, since - 3.5)
  const rise = 16 * climb * climb + 8 * climb
  const top = env.h - h - rise
  if (top + h * 1.8 < 0) return null
  return { x, top, h, burn }
}

/** A rocket as one would cut it in wood: a long nose, a waist, three fins. */
function drawRocket(g: G, env: Env, r: Rocket): void {
  const { x, top, h } = r
  const w = h * 0.082
  const at = (share: number): number => top + h * share
  if (r.burn > 0) {
    // The plume: three tapering tongues, the outer ones paler.
    const flicker = 0.86 + 0.14 * hash2(Math.floor(env.t * 9), 3)
    const length = h * (0.2 + 0.7 * r.burn) * flicker
    const y = at(0.93)
    for (const [share, tone] of [[1, 0.3], [0.72, 0.55], [0.42, 0.95]] as const) {
      g.beginPath()
      g.moveTo(x - w * 0.8 * share, y)
      g.lineTo(x, y + length * share)
      g.lineTo(x + w * 0.8 * share, y)
      g.closePath()
      g.fillStyle = ink(tone)
      g.fill()
    }
  }
  g.fillStyle = ink(1)
  // The fins, swept back, and the one that faces us.
  const span = h * ROCKET_SPAN
  for (const side of [-1, 1]) {
    g.beginPath()
    g.moveTo(x + side * w * 0.9, at(0.6))
    g.quadraticCurveTo(x + side * w * 1.5, at(0.8), x + side * span, at(0.97))
    g.lineTo(x + side * span, at(1))
    g.lineTo(x + side * (span - w * 0.62), at(1))
    g.quadraticCurveTo(x + side * w * 1.2, at(0.88), x + side * w * 0.66, at(0.84))
    g.closePath()
    g.fill()
  }
  // The body.
  g.beginPath()
  g.moveTo(x, at(0))
  g.bezierCurveTo(x + w * 0.5, at(0.1), x + w, at(0.22), x + w, at(0.42))
  g.bezierCurveTo(x + w, at(0.62), x + w * 0.86, at(0.78), x + w * 0.62, at(0.88))
  g.lineTo(x + w * 0.74, at(0.93))
  g.lineTo(x - w * 0.74, at(0.93))
  g.lineTo(x - w * 0.62, at(0.88))
  g.bezierCurveTo(x - w * 0.86, at(0.78), x - w, at(0.62), x - w, at(0.42))
  g.bezierCurveTo(x - w, at(0.22), x - w * 0.5, at(0.1), x, at(0))
  g.closePath()
  g.fill()
  g.fillRect(x - w * 0.16, at(0.7), w * 0.32, h * 0.3)
  // Cut into it: a band under the nose, and a window.
  g.fillStyle = PAPER
  g.fillRect(x - w * 1.1, at(0.245), w * 2.2, Math.max(5, h * 0.022))
  g.beginPath()
  g.arc(x, at(0.4), w * 0.42, 0, TAU)
  g.fill()
  g.fillRect(x - w * 1.1, at(0.655), w * 2.2, Math.max(5, h * 0.018))
}

/* The scene */

export const sky: Scene = {
  id: 'sky',
  cell: 5,
  dark: true,
  fps: 12,
  height: HEIGHT.sky,
  draw(g, env) {
    const s = sheet('sky', env)
    drawRoots(g, env, s)
    drawCrown(g, s, 1.3)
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
  input(event, env) {
    if (event.type !== 'down' || !layout) return false
    // Touching a star makes it ring.
    const { field, cols, rows, cw, ch } = layout
    const col = Math.floor(event.x / cw)
    const row = Math.floor(event.y / ch)
    let best = -1
    let bestFar = 3.5
    for (let dr = -2; dr <= 2; dr++) {
      for (let dc = -3; dc <= 3; dc++) {
        const c = col + dc
        const r = row + dr
        if (c < 0 || c >= cols || r < 0 || r >= rows || !field.star[r * cols + c]) continue
        const far = Math.hypot(dc, dr * 2)
        if (far < bestFar) {
          bestFar = far
          best = r * cols + c
        }
      }
    }
    if (best < 0) return false
    state.touched = { cell: best, at: env.t }
    state.sounds.push('bell')
    return false
  },
  step(env) {
    if (env.still) return
    if (state.arrived === null) state.arrived = env.t
    if (!state.ignited && env.t - state.arrived > 2.2) {
      state.ignited = true
      state.sounds.push('rocket')
    }
    if (state.sounds.length === 0) return
    const out = state.sounds
    state.sounds = []
    return out
  },
}
