import { labelsMarkup } from './labels.ts'
import { cellOf, drawTone, drawVeil, gridOf, preText, toRows, type Surface } from './render.ts'
import type { Env, Point, PointerInput, Scene, Sun } from './types.ts'
import { createWaves, type Waves } from './waves.ts'

/**
 * The renderer in the page. Every scene owns a figure box ([data-scene]) that already has its final height
 * (written by the build). The stage draws a scene only while its box is on screen: once a second, at the
 * scene's own fps when it asks for more, at 30 fps while water moves through it, and after input. The
 * characters go into one real <pre> per scene; labels lie over it; a veil canvas over both carries the
 * scene's greys and, at night, the lamp.
 */

export type StageOptions = {
  readonly scenes: readonly Scene[]
  readonly clock: () => Date
  readonly sun: (date: Date) => Sun
  readonly isNight: (sun: Sun) => boolean
  /** Plays a sound by name; returns false when it is missing or muted. */
  readonly play: (name: string) => boolean
  /** Below this width the page is laid out for phones. */
  readonly narrowBelow: number
  /** Called whenever night begins or ends. */
  readonly onNight?: (night: boolean) => void
}

export type Stage = {
  /** Still: no time, no water; drawn once and again only when the visitor acts. */
  setStill(still: boolean): void
  /** Highlights a row key in the scene with this id (null clears it). */
  setHighlight(scene: string, key: string | null): void
  readonly night: boolean
  /** Milliseconds of the last tone-to-text pass (conversion, rewrite, writing the <pre>) and of the last draw. */
  readonly timing: { convert: number; draw: number; frames: number }
}

/** Water: frames per second, and the light of the lamp. */
const WATER_FPS = 30
const LAMP_RADIUS = 340
/** How far the night dims the figure: ink at this fraction of paper (#ededed on #09090a gives about #3b3b3e). */
const NIGHT_DIM = 0.78
const PAPER_NIGHT = '#09090a'

type Mount = {
  readonly scene: Scene
  readonly box: HTMLElement
  readonly section: HTMLElement
  readonly cell: number
  readonly tone: Surface
  readonly veilSource: Surface
  pre: HTMLPreElement | null
  text: Text | null
  labels: HTMLDivElement | null
  veil: HTMLCanvasElement | null
  veilG: CanvasRenderingContext2D | null
  w: number
  h: number
  pageTop: number
  cached: Uint8Array | null
  bent: Uint8Array
  rows: string[]
  waves: Waves | null
  hasVeil: boolean
  visible: boolean
  dirty: boolean
  lampDirty: boolean
  nextTone: number
  /** The fps the next tick was planned with; when the scene changes it, the plan changes. */
  fps: number
  /** Key of the row (or label) pointed at in this scene's section, or null. */
  highlight: string | null
  lastWave: number
  lastText: string
  lastLabels: string
  pointer: Point | null
  /** The pointer that went down on the box, and whether the scene took its gesture. */
  down: { id: number; taken: boolean; last: Point } | null
}

function rgb(color: string): [number, number, number] {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color)?.[1]
  if (!hex) return [252, 252, 252]
  const full = hex.length === 3 ? [...hex].map((c) => c + c).join('') : hex
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16)) as [number, number, number]
}

function surface(): Surface {
  const canvas = document.createElement('canvas')
  const g = canvas.getContext('2d', { willReadFrequently: true })
  if (!g) throw new Error('no 2d canvas')
  return { canvas, g }
}

export function createStage(o: StageOptions): Stage {
  const narrowQuery = matchMedia(`(max-width: ${o.narrowBelow - 0.02}px)`)
  const plates: Record<string, CanvasImageSource | undefined> = {}
  const timing = { convert: 0, draw: 0, frames: 0 }
  let still = false
  let frozenT = 0
  let night = false
  let pageHeight = 0
  let raf = 0
  let timer = 0
  /** Advance of the <pre> font at its own size, measured; JetBrains Mono gives 6px at 10px. */
  let advance = 6
  let client: { x: number; y: number } | null = null

  const mounts: Mount[] = []
  for (const scene of o.scenes) {
    const box = document.querySelector<HTMLElement>(`[data-scene="${scene.id}"]`)
    if (!box) continue
    mounts.push({
      scene,
      box,
      section: (box.closest('section') as HTMLElement | null) ?? box,
      cell: cellOf(scene),
      tone: surface(),
      veilSource: surface(),
      pre: null,
      text: null,
      labels: null,
      veil: null,
      veilG: null,
      w: box.clientWidth,
      h: box.clientHeight,
      pageTop: 0,
      cached: null,
      bent: new Uint8Array(0),
      rows: [],
      waves: null,
      hasVeil: false,
      visible: false,
      dirty: true,
      lampDirty: false,
      nextTone: 0,
      fps: 0,
      highlight: null,
      lastWave: 0,
      lastText: '',
      lastLabels: '',
      pointer: null,
      down: null,
    })
  }

  // ---------- the world

  const t = (): number => (still ? frozenT : performance.now() / 1000)

  function env(m: Mount, date: Date, sun: Sun): Env {
    const waves = m.waves
    return {
      w: m.w,
      h: m.h,
      cell: m.cell,
      narrow: narrowQuery.matches,
      pageTop: m.pageTop,
      pageHeight,
      date,
      second: Math.floor(date.getTime() / 1000),
      t: t(),
      sun,
      night,
      pointer: m.pointer,
      highlight: m.highlight,
      plates,
      still,
      wave: waves ? (x, y) => waves.height(x, y) : () => 0,
    }
  }

  function layout(): void {
    let top = 0
    for (const m of mounts) {
      const w = m.box.clientWidth
      const h = m.box.clientHeight
      if (w !== m.w || h !== m.h) {
        m.w = w
        m.h = h
        m.waves = null
        m.dirty = true
        scalePre(m)
      }
      m.pageTop = top
      top += h
      if (!m.waves && !still) m.waves = createWaves(m.w, m.h)
    }
    pageHeight = top
  }

  function measure(): void {
    const probe = document.createElement('pre')
    probe.className = 'ascii probe'
    probe.textContent = 'x'.repeat(200)
    document.body.append(probe)
    const width = probe.getBoundingClientRect().width / 200
    probe.remove()
    if (width > 0 && Math.abs(width - advance) > 0.001) {
      advance = width
      for (const m of mounts) if (m.pre) scalePre(m)
    }
  }

  function scalePre(m: Mount): void {
    if (!m.pre) return
    // the line height of .ascii is 12px: a cell is `cell` wide and twice as tall
    m.pre.style.transform = `scale(${m.cell / advance}, ${(m.cell * 2) / 12})`
    // the <pre> covers the whole box, so a selection dragged anywhere over the figure lands in its text
    const { cols } = gridOf(m.w, m.h, m.cell)
    m.pre.style.width = `${cols * advance}px`
  }

  /** Replaces the build-time still of a scene with the live elements, the first time it is drawn. */
  function goLive(m: Mount): void {
    if (m.pre) return
    m.box.querySelectorAll('.still').forEach((el) => el.remove())
    const pre = document.createElement('pre')
    pre.className = 'ascii live'
    pre.setAttribute('aria-hidden', 'true')
    const text = document.createTextNode('')
    pre.append(text)
    const labels = document.createElement('div')
    labels.className = 'labels live'
    labels.setAttribute('aria-hidden', 'true')
    const veil = document.createElement('canvas')
    veil.className = 'veil live'
    veil.hidden = true
    m.box.append(pre, labels, veil)
    m.pre = pre
    m.text = text
    m.labels = labels
    m.veil = veil
    m.veilG = veil.getContext('2d')
    scalePre(m)
  }

  // ---------- drawing

  function drawScene(m: Mount, date: Date, sun: Sun, tick: boolean): void {
    goLive(m)
    const e = env(m, date, sun)
    if (tick) {
      const sounds = m.scene.step?.(e)
      if (sounds) for (const name of sounds) o.play(name)
    }
    const start = performance.now()
    m.cached = drawTone(m.scene, e, m.tone, m.cached ?? undefined)
    m.hasVeil = drawVeil(m.scene, e, m.veilSource)
    timing.draw = performance.now() - start
    m.dirty = false
    m.lampDirty = true
    write(m, e)
  }

  /** True while the visitor's selection reaches into this scene: its text must not change under it. */
  function selected(m: Mount): boolean {
    const selection = document.getSelection()
    return Boolean(selection && !selection.isCollapsed && selection.rangeCount && selection.containsNode(m.box, true))
  }

  function write(m: Mount, e: Env): void {
    if (!m.cached || !m.text || !m.labels) return
    if (selected(m)) {
      held.add(m)
      return
    }
    const start = performance.now()
    let tone = m.cached
    if (m.waves?.alive && !still) {
      if (m.bent.length !== tone.length) m.bent = new Uint8Array(tone.length)
      const { cols, rows } = gridOf(m.w, m.h, m.cell)
      m.waves.refract(tone, cols, rows * 2, m.cell, m.bent)
      tone = m.bent
    }
    toRows(m.scene, e, tone, m.rows)
    const text = preText(m.rows)
    if (text !== m.lastText) {
      m.text.data = text
      m.lastText = text
    }
    const markup = labelsMarkup(m.scene.labels?.(e) ?? [], m.w, m.h, `${m.scene.id}-live`, m.highlight)
    if (markup !== m.lastLabels) {
      m.labels.innerHTML = markup
      m.lastLabels = markup
    }
    timing.convert = performance.now() - start
    timing.frames++
  }

  /**
   * The veil is opaque and blends with what lies under it: on dark paper it darkens (white leaves the
   * characters as they are, paper hides them), on light paper it lightens (black leaves them, paper hides them).
   * Empty paper therefore stays exactly paper, without the banding a translucent layer would give.
   */
  function paintVeil(m: Mount): void {
    m.lampDirty = false
    const veil = m.veil
    const g = m.veilG
    if (!veil || !g) return
    const lamp = night && !m.scene.dark
    if (!m.hasVeil && !lamp) {
      veil.hidden = true
      return
    }
    const { cols, rows } = gridOf(m.w, m.h, m.cell)
    const width = cols
    const height = rows * 2
    if (veil.width !== width) veil.width = width
    if (veil.height !== height) veil.height = height
    veil.style.width = `${cols * m.cell}px`
    veil.style.height = `${rows * 2 * m.cell}px`
    veil.hidden = false
    const dark = m.scene.dark || night
    const paper = dark ? PAPER_NIGHT : getComputedStyle(m.box).getPropertyValue('--paper').trim() || '#fcfcfc'
    const [r, gr, b] = rgb(paper)
    veil.style.mixBlendMode = dark ? 'darken' : 'lighten'
    g.globalCompositeOperation = 'source-over'
    g.fillStyle = dark ? '#fff' : '#000'
    g.fillRect(0, 0, width, height)
    if (m.hasVeil) {
      // the scene's veil, black on transparent, turned into paper
      const tint = m.veilSource
      tint.g.save()
      tint.g.setTransform(1, 0, 0, 1, 0, 0)
      tint.g.globalCompositeOperation = 'source-in'
      tint.g.fillStyle = paper
      tint.g.fillRect(0, 0, width, height)
      tint.g.restore()
      g.drawImage(tint.canvas as HTMLCanvasElement, 0, 0)
    }
    if (lamp) {
      const paperAt = (a: number): string => `rgba(${r},${gr},${b},${a})`
      const local = client ? toLocal(m, client) : null
      if (local) {
        const x = local.x / m.cell
        const y = local.y / m.cell
        const gradient = g.createRadialGradient(x, y, 0, x, y, LAMP_RADIUS / m.cell)
        gradient.addColorStop(0, paperAt(0))
        gradient.addColorStop(0.45, paperAt(NIGHT_DIM * 0.45))
        gradient.addColorStop(1, paperAt(NIGHT_DIM))
        g.fillStyle = gradient
      } else {
        g.fillStyle = paperAt(NIGHT_DIM)
      }
      g.fillRect(0, 0, width, height)
    }
  }

  function frame(now: number): void {
    raf = 0
    const date = o.clock()
    const sun = o.sun(date)
    const isNight = o.isNight(sun)
    if (isNight !== night) {
      night = isNight
      for (const m of mounts) m.dirty = true
      o.onNight?.(night)
    }
    for (const m of mounts) {
      if (!m.visible) continue
      // a few ms early is on time: frames come every 16.7 ms
      const tick = !still && now >= m.nextTone - 4
      const waving = Boolean(m.waves?.alive) && !still && now - m.lastWave >= 1000 / WATER_FPS - 4
      if (m.dirty || tick) {
        if (waving) stepWaves(m, now)
        drawScene(m, date, sun, tick || m.dirty)
        if (tick) m.nextTone = nextTone(m, now)
      } else if (waving) {
        stepWaves(m, now)
        write(m, env(m, date, sun))
      }
      if (m.lampDirty) paintVeil(m)
      // fps is read afresh: a scene may raise it (in step or input) to keep itself running, and drop it to 0
      const fps = m.scene.fps ?? 0
      if (fps !== m.fps) {
        m.fps = fps
        m.nextTone = fps > 0 ? Math.min(m.nextTone, now + 1000 / fps) : onTheSecond(now)
      }
    }
    schedule()
  }

  function stepWaves(m: Mount, now: number): void {
    const steps = m.lastWave ? Math.min(3, Math.max(1, Math.round((now - m.lastWave) / (1000 / WATER_FPS)))) : 1
    for (let i = 0; i < steps; i++) m.waves?.step()
    m.lastWave = m.waves?.alive ? now : 0
  }

  function nextTone(m: Mount, now: number): number {
    const fps = m.scene.fps ?? 0
    m.fps = fps
    // keep the beat: plan from the last planned tick, unless the scene fell behind
    if (fps > 0) return now - m.nextTone < 1000 / fps ? Math.max(now, m.nextTone) + 1000 / fps : now + 1000 / fps
    return onTheSecond(now)
  }

  /** The next whole second, so every once-a-second scene ticks with the clock. */
  function onTheSecond(now: number): number {
    return now + 1000 - (Date.now() % 1000) + 5
  }

  function schedule(): void {
    if (raf || document.hidden) return
    let soonest = Infinity
    const now = performance.now()
    for (const m of mounts) {
      if (!m.visible) continue
      if (m.dirty || m.lampDirty) soonest = 0
      else if (!still) {
        soonest = Math.min(soonest, m.waves?.alive ? m.lastWave + 1000 / WATER_FPS - now : m.nextTone - now)
      }
    }
    if (soonest === Infinity) return
    clearTimeout(timer)
    if (soonest <= 20) raf = requestAnimationFrame(frame)
    else
      timer = window.setTimeout(() => {
        if (!raf) raf = requestAnimationFrame(frame)
      }, soonest - 12)
  }

  function redraw(m?: Mount): void {
    for (const x of m ? [m] : mounts) x.dirty = true
    schedule()
  }

  // ---------- input

  function toLocal(m: Mount, p: { x: number; y: number }): Point {
    const r = m.box.getBoundingClientRect()
    return { x: p.x - r.left, y: p.y - r.top }
  }

  const inside = (m: Mount, p: Point): boolean => p.x >= 0 && p.y >= 0 && p.x < m.w && p.y < m.h

  function input(m: Mount, type: PointerInput['type'], p: Point, pointerType?: PointerInput['pointerType']): boolean {
    if (!m.scene.input) return false
    const date = o.clock()
    const taken = m.scene.input({ type, x: p.x, y: p.y, pointerType }, env(m, date, o.sun(date)))
    if (taken) redraw(m)
    return taken
  }

  /** The pointer moved (mouse, pen, or a finger, also while the page scrolls): water and lamp. */
  function moved(x: number, y: number, last: { x: number; y: number } | null): void {
    client = { x, y }
    for (const m of mounts) {
      if (!m.visible) continue
      const p = toLocal(m, client)
      m.pointer = inside(m, p) ? p : null
      if (night && !m.scene.dark) m.lampDirty = true
      if (still || !m.waves || !last || !m.pointer) continue
      const distance = Math.hypot(x - last.x, y - last.y)
      if (distance < 1) continue
      // a slow hand barely ripples; a fast stroke sends a wave, never a splash
      m.waves.poke(p.x, p.y, Math.min(1, distance / 45))
    }
    schedule()
  }

  let lastClient: { x: number; y: number } | null = null
  addEventListener(
    'pointermove',
    (e) => {
      if (e.pointerType === 'touch') return
      moved(e.clientX, e.clientY, lastClient)
      lastClient = { x: e.clientX, y: e.clientY }
    },
    { passive: true },
  )
  document.documentElement.addEventListener('pointerleave', () => {
    client = null
    lastClient = null
    for (const m of mounts) {
      m.pointer = null
      if (night) m.lampDirty = true
    }
    schedule()
  })
  // fingers: touch events keep coming while the page scrolls, pointer events do not
  let lastTouch: { x: number; y: number } | null = null
  const touch = (e: TouchEvent): void => {
    const f = e.touches[0]
    if (!f) return
    moved(f.clientX, f.clientY, e.type === 'touchstart' ? null : lastTouch)
    lastTouch = { x: f.clientX, y: f.clientY }
  }
  addEventListener('touchstart', touch, { passive: true })
  addEventListener('touchmove', touch, { passive: true })
  addEventListener('scroll', () => {
    // the boxes move under a resting pointer: the lamp follows the page
    if (night && client) for (const m of mounts) if (m.visible && !m.scene.dark) m.lampDirty = true
    schedule()
  }, { passive: true })

  for (const m of mounts) {
    if (!m.scene.input) continue
    const box = m.box
    const kind = (e: PointerEvent): PointerInput['pointerType'] =>
      e.pointerType === 'touch' || e.pointerType === 'pen' ? e.pointerType : 'mouse'

    /** The scene takes the gesture: capture the pointer, no selection, no scrolling until it ends. */
    const claim = (e: PointerEvent): void => {
      if (!m.down || m.down.taken) return
      m.down.taken = true
      box.classList.add('held')
      document.documentElement.classList.add('holding')
      // a selection the first pixels of a mouse drag may have begun goes away
      if (e.pointerType === 'mouse') document.getSelection()?.removeAllRanges()
      try {
        box.setPointerCapture(e.pointerId)
      } catch {
        // a pointer that is already gone
      }
    }
    const release = (): void => {
      m.down = null
      box.classList.remove('held')
      if (!mounts.some((x) => x.down?.taken)) document.documentElement.classList.remove('holding')
    }

    box.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || (e.target as Element).closest('a, button')) return
      const p = toLocal(m, { x: e.clientX, y: e.clientY })
      m.down = { id: e.pointerId, taken: false, last: p }
      if (input(m, 'down', p, kind(e))) {
        e.preventDefault()
        claim(e)
      }
    })
    box.addEventListener('pointermove', (e) => {
      const p = toLocal(m, { x: e.clientX, y: e.clientY })
      if (m.down && m.down.id !== e.pointerId) return
      if (!m.down && !inside(m, p)) return
      if (m.down) m.down.last = p
      if (input(m, 'move', p, kind(e)) && m.down && !m.down.taken) claim(e)
    })
    // Pointer events come before the touch events of the same movement, so a claim made in pointermove
    // already stops this touchmove from scrolling the page. Non-passive, but only cancels during a held gesture.
    const hold = (e: TouchEvent): void => {
      if (m.down?.taken && e.cancelable) e.preventDefault()
    }
    box.addEventListener('touchstart', hold, { passive: false })
    box.addEventListener('touchmove', hold, { passive: false })
    const end = (e: PointerEvent): void => {
      if (!m.down || m.down.id !== e.pointerId) return
      const cancel = e.type === 'pointercancel'
      // a cancel has no position of its own: the last one stands
      const p = cancel ? m.down.last : toLocal(m, { x: e.clientX, y: e.clientY })
      release()
      input(m, cancel ? 'cancel' : 'up', p, kind(e))
    }
    box.addEventListener('pointerup', end)
    box.addEventListener('pointercancel', end)
    // the box lost its capture without an up (not the implicit capture of a child, handed over in claim)
    box.addEventListener('lostpointercapture', (e) => {
      if (e.target === box && m.down?.taken && m.down.id === e.pointerId) end(new PointerEvent('pointercancel', e))
    })
    box.addEventListener('selectstart', (e) => {
      if (m.down?.taken) e.preventDefault()
    })
  }

  // ---------- rows and labels that point at each other

  /**
   * Every row of a section carries a key in data-symbol (the products their visible symbol). Pointing at or
   * focusing a row, or a label with that key in the figure, highlights it for the scene of that section only.
   */
  function setHighlight(m: Mount, key: string | null): void {
    if (key === m.highlight) return
    m.highlight = key
    m.section.querySelectorAll<HTMLElement>('[data-symbol]').forEach((el) => {
      el.classList.toggle('on', key !== null && el.dataset.symbol === key)
    })
    redraw(m)
  }

  // a mouse or a pen points; a finger taps, and the tap holds until the next tap elsewhere
  const pointing = (e: PointerEvent): boolean => e.pointerType !== 'touch'
  for (const m of mounts) {
    m.box.addEventListener('pointerover', (e) => {
      const label = (e.target as Element).closest<HTMLElement>('.labels [data-symbol]')
      if (label && pointing(e)) setHighlight(m, label.dataset.symbol ?? null)
    })
    m.box.addEventListener('pointerout', (e) => {
      const label = (e.target as Element).closest('.labels [data-symbol]')
      if (label && pointing(e) && !label.contains(e.relatedTarget as Node | null)) setHighlight(m, null)
    })
    m.section.querySelectorAll<HTMLElement>('.text [data-symbol]').forEach((row) => {
      const key = row.dataset.symbol ?? null
      row.addEventListener('pointerenter', (e) => {
        if (pointing(e)) setHighlight(m, key)
      })
      row.addEventListener('pointerleave', (e) => {
        if (pointing(e)) setHighlight(m, null)
      })
      row.addEventListener('focusin', () => setHighlight(m, key))
      row.addEventListener('focusout', () => setHighlight(m, null))
    })
  }
  document.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch') return
    const target = (e.target as Element).closest<HTMLElement>('.text [data-symbol], .labels [data-symbol]')
    for (const m of mounts) {
      const here = target && m.section.contains(target) ? (target.dataset.symbol ?? null) : null
      setHighlight(m, here)
    }
  })

  // A selection freezes the characters it touches; once it is gone they catch up.
  const held = new Set<Mount>()
  document.addEventListener('selectionchange', () => {
    for (const m of held) {
      if (selected(m)) continue
      held.delete(m)
      m.dirty = true
    }
    schedule()
  })

  // ---------- what is on screen

  const seen = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        const m = mounts.find((x) => x.box === entry.target)
        if (!m) continue
        m.visible = entry.isIntersecting
        if (m.visible && !m.pre) m.dirty = true
      }
      schedule()
    },
    { rootMargin: '160px 0px' },
  )
  for (const m of mounts) seen.observe(m.box)

  const resized = new ResizeObserver(() => {
    layout()
    schedule()
  })
  for (const m of mounts) resized.observe(m.box)
  narrowQuery.addEventListener('change', () => redraw())

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      cancelAnimationFrame(raf)
      clearTimeout(timer)
      raf = 0
    } else schedule()
  })

  // ---------- plates and the font

  for (const name of new Set(o.scenes.flatMap((scene) => scene.plates ?? []))) {
    const image = new Image()
    image.decoding = 'async'
    image.onload = () => {
      plates[name] = image
      for (const m of mounts) if (m.scene.plates?.includes(name)) m.dirty = true
      schedule()
    }
    image.onerror = () => {
      if (image.src.endsWith('.png')) image.src = `/plates/${name}.webp`
    }
    image.src = `/plates/${name}.png`
  }

  measure()
  document.fonts?.ready.then(() => {
    measure()
    redraw()
  })
  document.fonts?.addEventListener?.('loadingdone', () => measure())

  layout()
  schedule()

  return {
    setStill(value) {
      if (value === still) return
      still = value
      frozenT = performance.now() / 1000
      for (const m of mounts) {
        m.waves = still ? null : createWaves(m.w, m.h)
        m.lastWave = 0
      }
      redraw()
    },
    setHighlight(scene, key) {
      const m = mounts.find((x) => x.scene.id === scene)
      if (m) setHighlight(m, key)
    },
    get night() {
      return night
    },
    timing,
  }
}
