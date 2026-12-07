/**
 * The night sky at the top of the page: a slowly turning galaxy of words on the canvas grid, his
 * interests as constellations, a rare shooting star, and a rocket that lifts off once.
 * The pure parts (the field, the figures, the meteor path) live in sky-field.ts.
 */

import { mountGrid, type Grid } from './grid.ts'
import { every, motionAllowed, onMotionChange } from './motion.ts'
import { STILL_TIME, galaxyShape, makeField, meteor, meteorTail, random, renderField, type Field, type Meteor, type Rect } from './sky-field.ts'
import { play } from './sound/index.ts'

const FPS = 12
const SPACE = 32
/** Twinkle: one background star at a time steps through these glyphs. */
const TWINKLE = '+*+'
/** Plume marks from fresh to old. */
const PLUME = '*+:.'

type Phase = 'stand' | 'hold' | 'burn' | 'climb' | 'gone' | 'parked'
type Puff = { x: number; y: number; vx: number; vy: number; age: number; life: number }

export function initSky(): void {
  const sky = document.querySelector<HTMLElement>('[data-sky]')
  const host = sky?.querySelector<HTMLElement>('[data-field]')
  if (!sky || !host) return
  initConstellations(sky)
  initThemeColor(sky)
  if (typeof ResizeObserver !== 'function' || typeof IntersectionObserver !== 'function') return

  const rocketEl = sky.querySelector<HTMLElement>('[data-rocket]')
  const flames = [...(sky.querySelector<HTMLTemplateElement>('[data-flames]')?.content.querySelectorAll('pre') ?? [])].map(
    (pre) => (pre.textContent ?? '').split('\n'),
  )
  const next = random(Date.now() & 0xffff)
  const decoder = new TextDecoder()

  let grid: Grid | null = null
  let field: Field | null = null
  let codes = new Uint8Array(0)
  let inks = new Uint8Array(0)
  let line = [new Uint8Array(0), new Uint8Array(0), new Uint8Array(0)]
  let colours = ['', '', '']
  let quiet: Rect[] = []
  let stars: number[] = []
  let cols = 0
  let rows = 0
  let top = 0
  let bottom = 0
  let whole = true
  let origin = performance.now()
  // Which rows are on screen (kept by an observer below): drawing is kept to those rows.
  const visible = { top: 0, bottom: 0 }
  const first = [0, 0, 0]
  const last = [0, 0, 0]

  // The rocket, in cells: body text, its left column and top row while standing.
  let body: string[] = []
  let bodyCol = 0
  let bodyTop = 0
  let nozzle = 0
  let phase: Phase = 'stand'
  let arrived = false
  let since = 0
  let climbed = 0
  const puffs: Puff[] = []

  // One eye-catching thing at a time: shooting star, twinkle and rocket share this.
  let busyUntil = 0
  let nextMeteor = performance.now() + 14000 + next() * 16000
  let nextTwinkle = performance.now() + 4000
  let shooting: { m: Meteor; f: number } | null = null
  let twinkle: { at: number; f: number } | null = null

  const inQuiet = (col: number, row: number): boolean =>
    quiet.some((z) => col >= z.col - 1 && col <= z.col + z.cols && row >= z.row && row < z.row + z.rows)

  const put = (col: number, row: number, code: number, ink: number): void => {
    if (col < 0 || col >= cols || row < top || row >= bottom || row < 0 || row >= rows) return
    const i = row * cols + col
    codes[i] = code
    inks[i] = ink
  }

  const measure = (g: Grid): void => {
    const box = host.getBoundingClientRect()
    const cell = g.cell
    const toRect = (r: DOMRect, padCols: number, padRows: number): Rect => ({
      col: Math.floor((r.left - box.left) / cell.w) - padCols,
      row: Math.floor((r.top - box.top) / cell.h) - padRows,
      cols: Math.ceil(r.width / cell.w) + padCols * 2,
      rows: Math.ceil(r.height / cell.h) + padRows * 2,
    })
    quiet = [...sky.querySelectorAll<HTMLElement>('[data-quiet]')].map((el) => toRect(el.getBoundingClientRect(), 3, 1))
    const pre = [...(rocketEl?.querySelectorAll('pre') ?? [])].find((el) => el.getClientRects().length > 0)
    if (pre) {
      const r = pre.getBoundingClientRect()
      body = (pre.textContent ?? '').split('\n')
      bodyCol = Math.round((r.left - box.left) / cell.w)
      bodyTop = Math.round((r.top - box.top) / cell.h)
      const last = body[body.length - 1] ?? ''
      const from = last.search(/\S/)
      nozzle = bodyCol + Math.round((Math.max(0, from) + last.trimEnd().length) / 2)
      quiet.push(toRect(r, 2, 1))
    }
    const style = getComputedStyle(host)
    colours = ['--sky-dim', '--sky-mid', '--sky-bright'].map((name) => style.getPropertyValue(name).trim() || '#777')
  }

  const resize = (g: Grid): void => {
    grid = g
    measure(g)
    cols = g.cols
    rows = g.rows
    field = makeField(galaxyShape(cols, rows, g.cell.w, g.cell.h, quiet))
    codes = new Uint8Array(cols * rows)
    inks = new Uint8Array(cols * rows)
    line = [new Uint8Array(cols), new Uint8Array(cols), new Uint8Array(cols)]
    stars = []
    for (let i = 0; i < field.star.length; i++) if (field.star[i] && field.ring[i] < 0) stars.push(i)
    whole = true
    render(performance.now())
  }

  /* The rocket and its plume */

  const flameAt = (now: number): string[] => flames[Math.floor(now / 110) % Math.max(1, flames.length)] ?? []

  const drawRocket = (now: number): void => {
    if (phase === 'gone' || !body.length) return
    const y = phase === 'parked' ? Math.max(2, Math.round(rows * 0.1)) : bodyTop - climbed
    for (let r = 0; r < body.length; r++) {
      const text = body[r]
      for (let c = 0; c < text.length; c++) {
        const code = text.charCodeAt(c)
        // The whole width of the drawing is solid, so the field does not show through it.
        if (code !== SPACE || (c > text.search(/\S/) && c < text.trimEnd().length)) put(bodyCol + c, y + r, code, 3)
      }
    }
    if (phase === 'burn' || phase === 'climb') {
      const flame = flameAt(now)
      const width = Math.max(...flame.map((l) => l.length))
      const left = nozzle - Math.floor(width / 2)
      flame.forEach((text, r) => {
        for (let c = 0; c < text.length; c++) {
          if (text.charCodeAt(c) !== SPACE) put(left + c, y + body.length + r, text.charCodeAt(c), r < 3 ? 3 : 2)
        }
      })
    }
    if (phase === 'parked') {
      // Already high, with a short trail under it.
      for (let r = 0; r < 9; r++) put(nozzle, y + body.length + r, r % 2 ? 46 : 58, r < 4 ? 2 : 1)
    }
  }

  const stepRocket = (now: number): void => {
    if (phase === 'hold' && now - since > 900) {
      phase = 'burn'
      since = now
      play('rocket')
    } else if (phase === 'burn' && now - since > 1300) {
      phase = 'climb'
      since = now
    }
    if (phase === 'climb') {
      // Slowly, then faster, then steady: whole rows per frame, at most two.
      const s = (now - since) / 1000
      climbed = s < 4 ? Math.floor(3 * s * s) : 48 + Math.floor(24 * (s - 4))
      if (bodyTop - climbed + body.length < -2) {
        phase = 'gone'
        busyUntil = now + 4000
      }
    }
    if (phase === 'burn' || phase === 'climb') {
      const flame = flameAt(now)
      const tail = bodyTop - climbed + body.length + flame.length
      const ground = phase === 'burn'
      for (let k = 0; k < (ground ? 3 : 2); k++) {
        if (puffs.length > 140) break
        puffs.push({
          x: nozzle + (next() - 0.5) * 3,
          y: tail,
          vx: (next() - 0.5) * (ground ? 2.4 : 0.6),
          vy: ground ? -next() * 0.15 : next() * 0.1,
          age: 0,
          life: 18 + next() * (ground ? 26 : 40),
        })
      }
    }
    for (let i = puffs.length - 1; i >= 0; i--) {
      const p = puffs[i]
      p.age++
      p.x += p.vx
      p.y += p.vy
      p.vx *= 0.9
      if (p.age > p.life) puffs.splice(i, 1)
    }
  }

  const drawPlume = (): void => {
    for (const p of puffs) {
      const k = p.age / p.life
      put(Math.round(p.x), Math.round(p.y), PLUME.charCodeAt(Math.min(3, Math.floor(k * 4))), k < 0.25 ? 3 : k < 0.6 ? 2 : 1)
    }
    if (phase === 'climb' || phase === 'gone') {
      // The life line goes on as the trail: faint dots from the launch pad up to the rocket.
      const from = Math.max(0, bodyTop - climbed + body.length + 6)
      for (let r = from; r < bodyTop + body.length; r += 2) if (codes[r * cols + nozzle] === SPACE) put(nozzle, r, 46, 1)
    }
  }

  /* Shooting stars and twinkles */

  const stepEvents = (now: number): void => {
    const rocketBusy = phase === 'hold' || phase === 'burn' || phase === 'climb'
    if (!shooting && !twinkle && !rocketBusy && now > busyUntil && now > nextMeteor) {
      const m = meteor(Math.floor(next() * 1e9), cols, Math.max(2, top + 4), Math.min(Math.round(rows * 0.7), bottom - 4))
      nextMeteor = now + 25000 + next() * 25000
      if (m) shooting = { m, f: 0 }
    }
    if (!shooting && !twinkle && !rocketBusy && now > busyUntil && now > nextTwinkle && stars.length) {
      const visible = stars.filter((i) => i >= top * cols && i < bottom * cols)
      if (visible.length) twinkle = { at: visible[Math.floor(next() * visible.length)], f: 0 }
      nextTwinkle = now + 5000 + next() * 7000
    }
  }

  const drawEvents = (now: number): void => {
    if (shooting) {
      const { m, f } = shooting
      const last = m.heads.length - 1
      const fade = Math.max(0, f - last)
      const tail = meteorTail(m, f).slice(0, Math.max(0, m.tail - fade * 3))
      tail.forEach(([c, r], s) => {
        if (!inQuiet(c, r)) put(c, r, s < 2 ? 61 : s < m.tail - 2 ? 45 : 46, s < 2 ? 3 : s < 5 ? 2 : 1)
      })
      const [hc, hr] = m.heads[Math.min(f, last)]
      if (f <= last && !inQuiet(hc, hr)) put(hc, hr, 42, 3)
      shooting.f++
      if (!tail.length && f > last) {
        shooting = null
        busyUntil = now + 2000
      }
    }
    if (twinkle) {
      const step = Math.floor(twinkle.f / 2)
      if (step < TWINKLE.length) {
        const row = Math.floor(twinkle.at / cols)
        put(twinkle.at - row * cols, row, TWINKLE.charCodeAt(step), 3)
        twinkle.f++
      } else {
        twinkle = null
        busyUntil = now + 1500
      }
    }
  }

  /* One frame */

  const emit = (from: number, to: number): void => {
    if (!grid) return
    for (let row = from; row < to; row++) {
      const base = row * cols
      for (let k = 0; k < 3; k++) {
        line[k].fill(SPACE)
        first[k] = cols
        last[k] = -1
      }
      for (let col = 0; col < cols; col++) {
        const ink = inks[base + col]
        if (!ink || codes[base + col] === SPACE) continue
        const k = ink - 1
        line[k][col] = codes[base + col]
        if (col < first[k]) first[k] = col
        last[k] = col
      }
      for (let k = 0; k < 3; k++) {
        if (last[k] >= 0) grid.text(decoder.decode(line[k].subarray(first[k], last[k] + 1)), colours[k], row, first[k])
      }
    }
  }

  const render = (now: number): void => {
    if (!grid || !field) return
    const moving = motionAllowed()
    const t = moving ? STILL_TIME + (now - origin) / 1000 : STILL_TIME
    if (whole || !moving) {
      top = 0
      bottom = rows
    } else {
      top = Math.max(0, visible.top - 12)
      bottom = Math.min(rows, visible.bottom + 12)
    }
    renderField(field, t, codes, inks, top, bottom)
    if (moving) {
      stepRocket(now)
      stepEvents(now)
    } else if (phase !== 'gone') {
      // Without motion the rocket is already high, with a short trail.
      phase = 'parked'
      puffs.length = 0
    }
    drawPlume()
    drawRocket(now)
    if (moving) drawEvents(now)
    if (whole || !moving) grid.clear()
    else grid.clearRows(top, bottom - top)
    emit(top, bottom)
    whole = false
    sky.classList.add('live')
  }

  // Which rows are on screen, at 2 % steps of the field's height.
  const view = new IntersectionObserver(
    ([entry]) => {
      if (!entry || !grid) return
      const h = grid.cell.h
      visible.top = Math.floor((entry.intersectionRect.top - entry.boundingClientRect.top) / h)
      visible.bottom = Math.ceil((entry.intersectionRect.bottom - entry.boundingClientRect.top) / h)
    },
    { threshold: Array.from({ length: 51 }, (_, i) => i / 50) },
  )
  view.observe(host)

  // The rocket lifts off once, when the visitor has arrived in the sky.
  if (rocketEl) {
    const arrival = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return
        arrived = true
        arrival.disconnect()
        if (phase !== 'stand' || !motionAllowed()) return
        phase = 'hold'
        since = performance.now()
      },
      { rootMargin: '-35% 0px -20% 0px' },
    )
    arrival.observe(rocketEl)
  }

  let stop: (() => void) | null = null
  onMotionChange((allowed) => {
    stop?.()
    stop = null
    if (allowed) {
      origin = performance.now()
      // Parked while motion was off: before arrival it stands again, after arrival it has gone.
      if (phase === 'parked') phase = arrived ? 'gone' : 'stand'
      whole = true
      stop = every(FPS, render, host)
    } else {
      render(performance.now())
    }
  })

  mountGrid(host, resize).catch(() => {
    // No canvas: the still frame in the page stays.
  })
}

/* Constellations: hover, focus or tap draws the lines and plays one soft note. */

function initConstellations(sky: HTMLElement): void {
  for (const li of sky.querySelectorAll<HTMLElement>('[data-constellations] > li')) {
    const button = li.querySelector<HTMLButtonElement>('button')
    if (!button) continue
    const rate = Number(button.dataset.chime) || 1
    let last = 0
    const chime = (): void => {
      const now = performance.now()
      if (now - last < 400) return
      last = now
      play('chime', { rate })
    }
    li.addEventListener('pointerenter', (event) => {
      if (event.pointerType === 'mouse' || event.pointerType === 'pen') chime()
    })
    button.addEventListener('focus', () => {
      if (button.matches(':focus-visible')) chime()
    })
    button.addEventListener('click', () => {
      const on = !li.classList.contains('on')
      li.classList.toggle('on', on)
      button.setAttribute('aria-pressed', String(on))
      chime()
    })
  }
}

/* Browser chrome: night while the sky fills the top of the window, paper below. */

function initThemeColor(sky: HTMLElement): void {
  let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
  if (!meta) {
    meta = document.createElement('meta')
    meta.name = 'theme-color'
    document.head.append(meta)
  }
  const tag = meta
  const root = getComputedStyle(document.documentElement)
  const night = root.getPropertyValue('--night').trim() || '#0b0b0c'
  const paper = tag.content || root.getPropertyValue('--paper').trim() || '#fcfcfc'
  const dark = new Set<Element>()
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) dark.add(entry.target)
        else dark.delete(entry.target)
      }
      tag.content = dark.size ? night : paper
    },
    { rootMargin: '0px 0px -99% 0px' },
  )
  observer.observe(sky)
  const duskNight = document.querySelector('.dusk-night')
  if (duskNight) observer.observe(duskNight)
}
