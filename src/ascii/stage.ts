import { Boil, BOIL_HZ, breathEnded, nextBreath, startBreath, type Breath } from './boil.ts'
import { labelsMarkup } from './labels.ts'
import { cellOf, drawTone, drawVeil, gridOf, preText, toRows, type Surface } from './render.ts'
import type { Env, Point, PointerInput, Scene, Sun } from './types.ts'

/**
 * The renderer in the page. Every scene owns a figure box ([data-scene]) that already has its final height
 * (written by the build). The stage draws a scene only while its box is on screen: once a second, at the
 * scene's own fps when it asks for more, and after input. A separate clock varies the characters
 * between draws. The characters go into one real <pre> per scene with labels and a veil over it.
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
}

export type Stage = {
  /** Freezes scene motion and redraws only when needed. */
  setStill(still: boolean): void
  /** Highlights a row key in the scene with this id (null clears it). */
  setHighlight(scene: string, key: string | null): void
  readonly night: boolean
  /** Latest stage timings in milliseconds and counters for draws that write or vary the characters. */
  readonly timing: { convert: number; draw: number; frames: number; boil: number; boilUpdates: number }
}

// Text nodes remain consecutive inside the one selectable <pre>.
const ROWS_PER_TEXT = 16

type Mount = {
  readonly scene: Scene
  readonly box: HTMLElement
  readonly section: HTMLElement
  readonly cell: number
  readonly tone: Surface
  readonly veilSource: Surface
  pre: HTMLPreElement | null
  text: Text[]
  labels: HTMLDivElement | null
  veil: HTMLCanvasElement | null
  veilG: CanvasRenderingContext2D | null
  w: number
  h: number
  pageTop: number
  cached: Uint8Array | null
  rows: string[]
  boil: Boil | null
  visible: boolean
  dirty: boolean
  nextTone: number
  /** The fps the next tick was planned with; when the scene changes it, the plan changes. */
  fps: number
  /** Key of the row (or label) pointed at in this scene's section, or null. */
  highlight: string | null
  lastLabels: string
  /** The pointer that went down on the box, and whether the scene took its gesture. */
  down: { id: number; taken: boolean; last: Point } | null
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
  const timing = { convert: 0, draw: 0, frames: 0, boil: 0, boilUpdates: 0 }
  let still = false
  let frozenT = 0
  let night = false
  let pageHeight = 0
  let raf = 0
  let timer = 0
  let nextBoil = 0
  let breathAt = nextBreath(tLive())
  let breath: { mount: Mount; band: Breath } | null = null
  /** Advance of the <pre> font at its own size, measured; JetBrains Mono gives 6px at 10px. */
  let advance = 6
  let client: Point | null = null
  let selectionStart: { mount: Mount; id: number } | null = null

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
      text: [],
      labels: null,
      veil: null,
      veilG: null,
      w: box.clientWidth,
      h: box.clientHeight,
      pageTop: 0,
      cached: null,
      rows: [],
      boil: null,
      visible: false,
      dirty: true,
      nextTone: 0,
      fps: 0,
      highlight: null,
      lastLabels: '',
      down: null,
    })
  }

  // ---------- the world

  function tLive(): number {
    return performance.now() / 1000
  }

  const t = (): number => (still ? frozenT : tLive())

  function env(m: Mount, date: Date, sun: Sun): Env {
    const pointer = client ? toLocal(m, client) : null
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
      pointer: pointer && inside(m, pointer) ? pointer : null,
      highlight: m.highlight,
      plates,
      still,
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
        m.dirty = true
        scalePre(m)
      }
      m.pageTop = top
      top += h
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
    const labels = document.createElement('div')
    labels.className = 'labels live'
    labels.setAttribute('aria-hidden', 'true')
    const veil = document.createElement('canvas')
    veil.className = 'veil live'
    veil.hidden = true
    m.box.append(pre, labels, veil)
    m.pre = pre
    m.labels = labels
    m.veil = veil
    m.veilG = veil.getContext('2d')
    scalePre(m)
  }

  // ---------- drawing

  function drawScene(m: Mount, date: Date, sun: Sun, boilTime: number | null): void {
    if (!m.pre && holdsText(m)) {
      held.add(m)
      m.dirty = false
      return
    }
    goLive(m)
    const e = env(m, date, sun)
    const sounds = m.scene.step?.(e)
    if (sounds) for (const name of sounds) o.play(name)
    const start = performance.now()
    const tone = drawTone(m.scene, e, m.tone, m.cached ?? undefined)
    m.cached = tone
    const hasVeil = drawVeil(m.scene, e, m.veilSource)
    timing.draw = performance.now() - start
    m.dirty = false
    write(m, e, tone, boilTime)
    paintVeil(m, hasVeil)
  }

  /** True while the visitor's selection reaches into this scene: its text must not change under it. */
  function selected(m: Mount): boolean {
    const selection = document.getSelection()
    return Boolean(selection && !selection.isCollapsed && selection.rangeCount && selection.containsNode(m.box, true))
  }

  /** Keep the mouse-down anchor in place while the browser starts a text drag. */
  function holdsText(m: Mount): boolean {
    return selectionStart?.mount === m || selected(m)
  }

  function write(m: Mount, e: Env, tone: Uint8Array, boilTime: number | null): void {
    if (!m.labels) return
    if (holdsText(m)) {
      held.add(m)
      return
    }
    const start = performance.now()
    toRows(m.scene, e, tone, m.rows)
    if (still) writeText(m)
    else {
      m.boil ??= new Boil()
      m.boil.sync(m.rows, gridOf(m.w, m.h, m.cell).cols, m.scene.rewrite ? tone : undefined)
      if (boilTime === null) writeText(m)
      else advanceBoil(m, boilTime, true)
    }
    const markup = labelsMarkup(m.scene.labels?.(e) ?? [], m.w, m.h, `${m.scene.id}-live`, m.highlight)
    if (markup !== m.lastLabels) {
      m.labels.innerHTML = markup
      m.lastLabels = markup
    }
    timing.convert = performance.now() - start
    timing.frames++
  }

  function writeText(m: Mount, first = 0, last = m.rows.length): void {
    for (let part = Math.floor(first / ROWS_PER_TEXT); part < Math.ceil(last / ROWS_PER_TEXT); part++) {
      const start = part * ROWS_PER_TEXT
      const end = Math.min(start + ROWS_PER_TEXT, m.rows.length)
      const rows = m.boil ? m.boil.text(start, end) : preText(m.rows.slice(start, end))
      const value = end < m.rows.length ? rows + '\n' : rows
      const node = m.text[part]
      if (!node) {
        const text = document.createTextNode(value)
        m.pre?.append(text)
        m.text.push(text)
      } else if (node.data !== value) {
        node.data = value
      }
    }
    const count = Math.ceil(m.rows.length / ROWS_PER_TEXT)
    while (m.text.length > count) m.text.pop()?.remove()
  }

  function advanceBoil(m: Mount, time: number, full = false): void {
    if (!m.boil) return
    const start = performance.now()
    const top = m.box.getBoundingClientRect().top
    const height = m.cell * 2
    const first = Math.max(0, Math.floor(-top / height))
    const last = Math.min(m.rows.length, Math.ceil((innerHeight - top) / height))
    if (first < last) m.boil.step(time, breath?.mount === m ? breath.band : undefined, first, last)
    if (full) writeText(m)
    else if (first < last) writeText(m, first, last)
    timing.boil = performance.now() - start
    timing.boilUpdates++
  }

  function boilTime(): number | null {
    const time = t()
    if (still || time < nextBoil) return null
    // Skip missed ticks after a slow frame or a hidden tab.
    nextBoil = (Math.floor(time * BOIL_HZ) + 1) / BOIL_HZ
    if (breath && (!breath.mount.visible || breathEnded(breath.band, time))) breath = null
    if (time >= breathAt) {
      const visible = mounts.filter((m) => m.visible && m.boil && !holdsText(m))
      const mount = visible[Math.floor(Math.random() * visible.length)]
      if (mount) {
        breath = { mount, band: startBreath(time) }
        breathAt = nextBreath(time)
      }
    }
    return time
  }

  /**
   * The veil is opaque and blends with what lies under it: on dark paper it darkens (white leaves the
   * characters as they are, paper hides them), on light paper it lightens (black leaves them, paper hides them).
   * Empty paper therefore stays exactly paper, without the banding a translucent layer would give.
   */
  function paintVeil(m: Mount, hasVeil: boolean): void {
    const veil = m.veil
    const g = m.veilG
    if (!veil || !g) return
    if (!hasVeil) {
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
    const dark = m.scene.dark
    const paper = getComputedStyle(m.box).getPropertyValue('--paper').trim()
    veil.style.mixBlendMode = dark ? 'darken' : 'lighten'
    g.globalCompositeOperation = 'source-over'
    g.fillStyle = dark ? '#fff' : '#000'
    g.fillRect(0, 0, width, height)
    // The scene's veil is black on transparent. Tint it to the scene's paper.
    const tint = m.veilSource
    tint.g.save()
    tint.g.setTransform(1, 0, 0, 1, 0, 0)
    tint.g.globalCompositeOperation = 'source-in'
    tint.g.fillStyle = paper
    tint.g.fillRect(0, 0, width, height)
    tint.g.restore()
    g.drawImage(tint.canvas as HTMLCanvasElement, 0, 0)
  }

  function frame(now: number): void {
    raf = 0
    const date = o.clock()
    const sun = o.sun(date)
    const isNight = o.isNight(sun)
    if (isNight !== night) {
      night = isNight
      for (const m of mounts) m.dirty = true
    }
    const boil = boilTime()
    for (const m of mounts) {
      if (!m.visible) continue
      // a few ms early is on time: frames come every 16.7 ms
      const tick = !still && now >= m.nextTone - 4
      if (m.dirty || tick) {
        drawScene(m, date, sun, boil)
        if (tick) m.nextTone = nextTone(m, now)
      } else if (boil !== null) {
        if (holdsText(m)) held.add(m)
        else advanceBoil(m, boil)
      }
      // fps is read afresh: a scene may raise it (in step or input) to keep itself running, and drop it to 0
      const fps = m.scene.fps ?? 0
      if (fps !== m.fps) {
        m.fps = fps
        m.nextTone = fps > 0 ? Math.min(m.nextTone, now + 1000 / fps) : onTheSecond(now)
      }
    }
    schedule()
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
      if (m.dirty) soonest = 0
      else if (!still) soonest = Math.min(soonest, m.nextTone - now, nextBoil * 1000 - now)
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

  function toLocal(m: Mount, p: Point): Point {
    const r = m.box.getBoundingClientRect()
    return { x: p.x - r.left, y: p.y - r.top }
  }

  const inside = (m: Mount, p: Point): boolean => p.x >= 0 && p.y >= 0 && p.x < m.w && p.y < m.h

  function input(m: Mount, type: PointerInput['type'], p: Point, pointerType?: PointerInput['pointerType']): boolean {
    if (!m.scene.input) return false
    const date = o.clock()
    const result = m.scene.input({ type, x: p.x, y: p.y, pointerType }, env(m, date, o.sun(date)))
    if (result) redraw(m)
    return result === true && m.scene.id === 'now'
  }

  const track = (e: PointerEvent): void => {
    client = { x: e.clientX, y: e.clientY }
  }
  addEventListener('pointermove', track, { passive: true, capture: true })
  addEventListener('pointerdown', track, { passive: true, capture: true })
  document.documentElement.addEventListener('pointerleave', () => {
    client = null
  })
  const clearTouch = (e: PointerEvent): void => {
    if (e.pointerType === 'touch') client = null
  }
  addEventListener('pointerup', clearTouch, { passive: true })
  addEventListener('pointercancel', clearTouch, { passive: true })

  for (const m of mounts) {
    if (!m.scene.input) continue
    const box = m.box
    const kind = (e: PointerEvent): PointerInput['pointerType'] =>
      e.pointerType === 'touch' || e.pointerType === 'pen' ? e.pointerType : 'mouse'

    /** The scene takes the gesture: capture the pointer, no selection, no scrolling until it ends. */
    const claim = (e: PointerEvent): void => {
      if (!m.down || m.down.taken) return
      m.down.taken = true
      if (selectionStart?.id === e.pointerId) selectionStart = null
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
    addEventListener('pointerup', end)
    addEventListener('pointercancel', end)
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
  function releaseText(): void {
    for (const m of held) {
      if (holdsText(m)) continue
      held.delete(m)
      m.dirty = true
    }
    schedule()
  }
  document.addEventListener('selectionchange', releaseText)
  for (const m of mounts) {
    m.box.addEventListener('pointerdown', (e) => {
      if (e.isPrimary && e.button === 0) selectionStart = { mount: m, id: e.pointerId }
    }, { capture: true, passive: true })
  }
  const endSelection = (e: PointerEvent): void => {
    if (selectionStart?.id !== e.pointerId) return
    selectionStart = null
    releaseText()
  }
  addEventListener('pointerup', endSelection, { passive: true })
  addEventListener('pointercancel', endSelection, { passive: true })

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
      nextBoil = 0
      breathAt = nextBreath(frozenT)
      breath = null
      if (still) for (const m of mounts) m.boil = null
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
