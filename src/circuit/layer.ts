/**
 * The circuit as a layer of the `now` scene: gestures, clock, persistence, sound names and drawing.
 * It has no DOM of its own; the scene passes the geometry of the ten vessels on every call
 * (index 0 the centre, 1..9 the products in row order).
 *
 * Gestures are claimed only after they prove themselves: past 8 px for a mouse, after a 350 ms hold for touch,
 * and never when they did not start on a vessel. Until then `input` returns false and the page keeps
 * selection, links and scrolling.
 */
import type { Env, PointerInput } from '../ascii/types.ts'
import { drawCircuit, veilCircuit, type CircuitNode, type Pt, type ThreadView, type View } from './draw.ts'
import {
  advance,
  at,
  awakeMask,
  bit,
  createCircuit as createModel,
  createClock,
  createNoteGate,
  cutVessel,
  decode,
  encode,
  gateNotes,
  MAX_WIRES,
  pitchOf,
  rewind,
  step as stepModel,
  TICK_MS,
  toggleWire,
  type Circuit,
  type Vessel,
  type Wire,
} from './logic.ts'

export type { CircuitNode } from './draw.ts'

/** A pointer event as the renderer gives it; `pointerType` and `cancel` are used when present. */
export type CircuitPointer = {
  readonly type: PointerInput['type'] | 'cancel'
  readonly x: number
  readonly y: number
  readonly pointerType?: string
}

/** Where the sigil is kept. The default reads and writes the URL hash and localStorage `circle`. */
export type Persist = { read(): string | null; write(sigil: string): void }

export type CircuitOptions = {
  /** Tick length in ms (default 320). */
  readonly tickMs?: number
  /** null: keep nothing. Default: URL hash, then localStorage. */
  readonly persist?: Persist | null
  /** Clock for gesture timing in ms (default performance.now): env.t stands still under reduced motion. */
  readonly now?: () => number
  /** Called when a touch gesture is claimed (default: an 8 ms vibration where supported). */
  readonly vibrate?: () => void
  /** Called when a thread starts (default: clears the page's selection). */
  readonly clearSelection?: () => void
  /**
   * Whether the reader has text selected (default: a non-collapsed document selection). The lean holds still then,
   * so the characters under a selection are not redrawn.
   */
  readonly selecting?: () => boolean
}

export type CircuitLayer = {
  /** Pointer input in scene coordinates. True when the circuit takes the gesture. */
  input(event: CircuitPointer, env: Env, nodes: readonly CircuitNode[]): boolean
  /**
   * Advances the circuit (call every frame before draw). Returns sounds: plain names, and `piano:<semitones>` for
   * notes. Play them with `playCircuitSounds` from ./sound.ts.
   */
  step(env: Env, nodes: readonly CircuitNode[]): readonly string[]
  /** Draws wires, fronts, burning vessels, signs and the thread, after the figure. */
  draw(g: CanvasRenderingContext2D, env: Env, nodes: readonly CircuitNode[]): void
  /** At night: takes the dimming away around burning vessels and along wires. Call after the scene's own veil. */
  veil(g: CanvasRenderingContext2D, env: Env, nodes: readonly CircuitNode[]): void
  /** How far the drawing at a point leans toward the pointer (CSS px). Zero far from vessels and when still. */
  lean(x: number, y: number): Pt
  /** The toothed ring was cranked one tooth: +1 is one tick, -1 rewinds one. Nothing happens while asleep. */
  ringStep(direction: 1 | -1): void
  /** True while wires run: the ring should step one tooth per tick (`tickMs`) instead of once a second. */
  readonly awake: boolean
  readonly tickMs: number
  /** Ticks run so far, minus rewinds: the ring can follow it tooth for tooth. */
  readonly ticks: number
  /** True while a thread is out: the page should set user-select:none on the figure and prevent touch scrolling. */
  readonly dragging: boolean
  /** The wires in build order, as in the hash (`12.23.31`), or ''. */
  readonly sigil: string
  /** The vessels burning now, as a mask (bit v = vessel v), for drawings that want to mark them. */
  readonly burning: number
}

const MOUSE_SLOP = 8
const TOUCH_HOLD_MS = 350
const SNAP = { mouse: 24, touch: 32 }
const LEAN = { radius: 64, dragRadius: 48, max: 4.5, easeMs: 40 }
/** The share of a tick in which fronts move; the rest of the tick holds still. */
const MOVE_SHARE = 0.45
const REPLAY_EVERY = 5
const STORAGE_KEY = 'circle'

const hasWindow = (): boolean => typeof window !== 'undefined'

/** The URL hash wins over storage; anything invalid is ignored whole. */
export function browserPersist(): Persist {
  return {
    read() {
      if (!hasWindow()) return null
      const hash = window.location.hash
      if (decode(hash).length) return hash.slice(1)
      try {
        const kept = window.localStorage.getItem(STORAGE_KEY)
        return decode(kept).length ? kept : null
      } catch {
        return null
      }
    },
    write(sigil) {
      if (!hasWindow()) return
      try {
        const ours = decode(window.location.hash).length > 0
        if (sigil) window.history.replaceState(window.history.state, '', `#${sigil}`)
        else if (ours) window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search)
      } catch {
        /* the circuit still works without the address bar */
      }
      try {
        if (sigil) window.localStorage.setItem(STORAGE_KEY, sigil)
        else window.localStorage.removeItem(STORAGE_KEY)
      } catch {
        /* blocked storage */
      }
    },
  }
}

const easeOut = (x: number): number => 1 - (1 - x) * (1 - x) * (1 - x)

type Gesture = {
  from: Vessel
  x0: number
  y0: number
  t0: number
  touch: boolean
  claimed: boolean
  tip: Pt
  snap: Vessel | null
  /** The tip has been away from its own vessel, so coming back means "cut". */
  left: boolean
}

export function createCircuit(options: CircuitOptions = {}): CircuitLayer {
  const tickMs = options.tickMs ?? TICK_MS
  const now = options.now ?? (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()))
  const persist = options.persist === undefined ? browserPersist() : options.persist
  const vibrate =
    options.vibrate ??
    (() => {
      try {
        if (typeof navigator !== 'undefined') navigator.vibrate?.(8)
      } catch {
        /* no vibration */
      }
    })
  const clearSelection =
    options.clearSelection ??
    (() => {
      try {
        if (typeof document !== 'undefined') document.getSelection()?.removeAllRanges()
      } catch {
        /* nothing selected */
      }
    })

  const selecting =
    options.selecting ??
    (() => {
      try {
        return typeof document !== 'undefined' && document.getSelection()?.isCollapsed === false
      } catch {
        return false
      }
    })

  const model: Circuit = createModel()
  let pending: Wire[] = []
  let woken = false
  let loaded = false
  let held = false
  const clock = createClock(tickMs)
  const gate = createNoteGate(2, 4)
  let beat = 0
  let ticks = 0
  let replayIn = 0
  let lastT: number | null = null
  let tickAt = -Infinity
  let lit = 0
  let pauseUntil = -Infinity
  let gesture: Gesture | null = null
  let fall: { from: Vessel; tip: Pt; snap: Vessel | null; t0: number } | null = null
  let stub: { from: Vessel; t0: number } | null = null
  let lastMove: { x: number; y: number; at: number } | null = null
  /** A press that is not ours (it did not start on a vessel): a reader selecting text. */
  let foreign = false
  let p = 1
  let still = false
  let nodesSeen: readonly CircuitNode[] = []
  const leanNow: Pt[] = Array.from({ length: 10 }, () => ({ x: 0, y: 0 }))
  let near = 0
  const queue: string[] = []
  let tickTurn = 0
  /** The tick family turns through its three variants; the engine keeps them 45 ms apart. */
  const tickSound = (): string => `tick_${(tickTurn++ % 3) + 1}`

  const sigil = (): string => encode([...model.wires, ...pending])
  const awake = (): boolean => woken && model.wires.length + pending.length > 0

  function load(): void {
    if (loaded) return
    loaded = true
    if (!persist) return
    try {
      pending = decode(persist.read())
    } catch {
      pending = []
    }
  }

  function save(): void {
    try {
      persist?.write(sigil())
    } catch {
      /* nothing kept */
    }
  }

  function notes(mask: number): void {
    beat++
    for (const v of gateNotes(gate, mask, beat)) queue.push(`piano:${pitchOf(v).toFixed(2)}`)
  }

  function replayOne(silent: boolean): void {
    const w = pending.shift()
    if (!w) return
    toggleWire(model, w.a, w.b)
    if (!silent) queue.push(tickSound())
    replayIn = REPLAY_EVERY
  }

  /** One tick of the circuit, with the replay of a loaded sigil and the notes it may play. */
  function tick(t: number, silent = false): void {
    if (pending.length && --replayIn <= 0) replayOne(silent)
    const r = stepModel(model, held)
    lit = r.lit
    ticks++
    tickAt = t
    if (!silent) notes(r.lit)
    else beat++
  }

  function wake(t: number): void {
    if (woken || !pending.length) return
    woken = true
    if (still) {
      // no clock under reduced motion: run the replay out of sight, so the circuit arrives as it would have
      replayOne(true)
      while (pending.length) tick(t, true)
      queue.push(tickSound())
      lit = 0
    } else replayOne(false)
    save()
  }

  function settleIfEmpty(): void {
    if (model.wires.length + pending.length === 0) {
      model.hist = [0]
      model.woke = 0
      clock.acc = 0
      lit = 0
    }
  }

  function toggle(a: Vessel, b: Vessel): 'made' | 'cut' | 'refused' | 'invalid' {
    const i = pending.findIndex((w) => w.a === a && w.b === b)
    if (i >= 0) {
      pending.splice(i, 1)
      return 'cut'
    }
    return toggleWire(model, a, b, MAX_WIRES - pending.length)
  }

  function cutAll(v: Vessel): number {
    const before = pending.length
    pending = v === 0 ? [] : pending.filter((w) => w.a !== v && w.b !== v)
    return before - pending.length + cutVessel(model, v)
  }

  function hit(nodes: readonly CircuitNode[], x: number, y: number, touch: boolean): Vessel | null {
    let best: Vessel | null = null
    let bestD = Infinity
    for (let v = 0; v < Math.min(10, nodes.length); v++) {
      const n = nodes[v]
      const d = Math.hypot(x - n.x, y - n.y)
      const reach = Math.max(n.r, 12) + (touch ? 12 : 6)
      if (d <= reach && d < bestD) {
        best = v as Vessel
        bestD = d
      }
    }
    return best
  }

  function snapOf(nodes: readonly CircuitNode[], g: Gesture): Vessel | null {
    const radius = g.touch ? SNAP.touch : SNAP.mouse
    let best: Vessel | null = null
    let bestD = Infinity
    for (let v = 0; v < Math.min(10, nodes.length); v++) {
      if (v === 0 && g.from !== 0) continue // nothing goes into the centre
      if (v === g.from && !g.left) continue
      const n = nodes[v]
      const d = Math.hypot(g.tip.x - n.x, g.tip.y - n.y)
      if (d <= Math.max(radius, n.r + 6) && d < bestD) {
        best = v as Vessel
        bestD = d
      }
    }
    return best
  }

  function isTouch(e: CircuitPointer): boolean {
    if (e.pointerType) return e.pointerType !== 'mouse'
    // without a pointer type: a mouse is always seen hovering where it presses, a finger arrives from nowhere
    return !(lastMove && Math.hypot(lastMove.x - e.x, lastMove.y - e.y) < 3 && now() - lastMove.at < 2000)
  }

  function finish(g: Gesture, env: Env): void {
    const target = g.snap
    if (target === null) {
      fall = { from: g.from, tip: g.tip, snap: null, t0: env.t }
      return
    }
    if (target === g.from) {
      if (cutAll(g.from) > 0) queue.push('clack')
      settleIfEmpty()
      save()
      return
    }
    const r = toggle(g.from, target)
    if (r === 'made') {
      woken = true
      queue.push(tickSound())
    } else if (r === 'cut') queue.push('clack')
    else {
      if (r === 'refused') queue.push('clack')
      fall = { from: g.from, tip: g.tip, snap: target, t0: env.t }
    }
    settleIfEmpty()
    save()
  }

  function input(e: CircuitPointer, env: Env, nodes: readonly CircuitNode[]): boolean {
    load()
    still = env.still
    if (nodes.length < 10) return false
    const t = now()
    if (e.type === 'down') {
      const touch = isTouch(e)
      const v = hit(nodes, e.x, e.y, touch)
      gesture = null
      foreign = v === null
      if (v === null) return false
      gesture = { from: v, x0: e.x, y0: e.y, t0: t, touch, claimed: false, tip: { x: e.x, y: e.y }, snap: null, left: false }
      if (!woken && pending.length) wake(env.t)
      if (v === 0) {
        held = true
        if (awake() && bit(awakeMask(model.wires), 0)) queue.push('bell')
      }
      return false
    }
    if (e.type === 'move') {
      lastMove = { x: e.x, y: e.y, at: t }
      const g = gesture
      if (!g) return false
      const moved = Math.hypot(e.x - g.x0, e.y - g.y0)
      if (!g.claimed) {
        if (g.touch) {
          if (t - g.t0 < TOUCH_HOLD_MS) {
            if (moved > MOUSE_SLOP) {
              // a scroll that started on a vessel: let it go
              gesture = null
              if (g.from === 0) held = false
            }
            return false
          }
          vibrate()
        } else if (moved <= MOUSE_SLOP) return false
        g.claimed = true
        fall = null
        clearSelection()
        queue.push(tickSound())
      }
      g.tip = { x: e.x, y: e.y }
      const n = nodes[g.from]
      if (Math.hypot(e.x - n.x, e.y - n.y) > (g.touch ? SNAP.touch : SNAP.mouse) + 8) g.left = true
      const s = snapOf(nodes, g)
      if (s !== g.snap && s !== null) queue.push(tickSound())
      g.snap = s
      return true
    }
    // up or cancel
    foreign = false
    const g = gesture
    gesture = null
    if (!g) return false
    if (g.from === 0) held = false
    if (g.claimed) {
      if (e.type === 'up') finish(g, env)
      else fall = { from: g.from, tip: g.tip, snap: null, t0: env.t }
      return true
    }
    if (e.type === 'up' && g.touch && g.from !== 0 && t - g.t0 < TOUCH_HOLD_MS) stub = { from: g.from, t0: env.t }
    return false
  }

  function updateLean(env: Env, nodes: readonly CircuitNode[], dtMs: number): void {
    // a reader selecting text: hold everything as it is, so the characters under the selection stay
    if (!gesture?.claimed && (foreign || selecting())) return
    near = 0
    const target = gesture?.claimed ? gesture.tip : env.pointer
    const radius = gesture?.claimed ? LEAN.dragRadius : LEAN.radius
    const k = 1 - Math.exp(-Math.max(0, dtMs) / LEAN.easeMs)
    for (let v = 0; v < 10; v++) {
      const n = nodes[v]
      let tx = 0
      let ty = 0
      if (target && !(gesture?.claimed && v === gesture.from)) {
        const dx = target.x - n.x
        const dy = target.y - n.y
        const d = Math.hypot(dx, dy)
        if (d < radius) {
          if (env.still) near |= 1 << v
          else if (d > 0.5) {
            const m = LEAN.max * (1 - d / radius) ** 2
            tx = (dx / d) * m
            ty = (dy / d) * m
          }
        }
      }
      const cur = leanNow[v]
      leanNow[v] = env.still ? { x: 0, y: 0 } : { x: cur.x + (tx - cur.x) * k, y: cur.y + (ty - cur.y) * k }
    }
  }

  function step(env: Env, nodes: readonly CircuitNode[]): readonly string[] {
    load()
    still = env.still
    if (nodes.length >= 10) nodesSeen = nodes
    const dt = lastT === null ? 0 : (env.t - lastT) * 1000
    lastT = env.t
    if (nodes.length >= 10) updateLean(env, nodes, dt)
    if (awake() && !env.still && now() >= pauseUntil) {
      if (advance(clock, dt)) tick(env.t)
    } else clock.acc = 0
    p = env.still ? 1 : easeOut(Math.min(1, Math.max(0, (env.t - tickAt) * 1000) / (tickMs * MOVE_SHARE)))
    if (fall && (env.still || env.t - fall.t0 > 0.2)) fall = null
    if (stub && (env.still || env.t - stub.t0 > 0.4)) stub = null
    // at most one tick a frame: the family has a 45 ms cooldown, so a second one would be dropped anyway
    let ticked = false
    return queue.splice(0).filter((name) => {
      if (!name.startsWith('tick_')) return true
      if (ticked) return false
      ticked = true
      return true
    })
  }

  function view(env: Env): View {
    let thread: ThreadView | null = null
    if (gesture?.claimed) thread = { from: gesture.from, tip: gesture.tip, snap: gesture.snap, reach: 1 }
    else if (fall) {
      const life = Math.min(1, Math.max(0, (env.t - fall.t0) / 0.2))
      thread = { from: fall.from, tip: fall.tip, snap: null, reach: 1 - easeOut(life) }
    }
    return {
      circuit: model,
      pending,
      dormant: !woken,
      p,
      still: env.still,
      lit,
      held: held && bit(awakeMask(model.wires), 0) === 1,
      near,
      thread,
      stub: stub ? { from: stub.from, life: Math.min(1, (env.t - stub.t0) / 0.4) } : null,
      shift: lean,
    }
  }

  function lean(x: number, y: number): Pt {
    if (still || nodesSeen.length < 10) return { x: 0, y: 0 }
    let sx = 0
    let sy = 0
    for (let v = 0; v < 10; v++) {
      const l = leanNow[v]
      if (!l.x && !l.y) continue
      const n = nodesSeen[v]
      const disc = Math.max(n.r, 15) + 20
      const d = Math.hypot(x - n.x, y - n.y)
      if (d >= disc) continue
      const w = d <= disc * 0.6 ? 1 : 0.5 + 0.5 * Math.cos(((d - disc * 0.6) / (disc * 0.4)) * Math.PI)
      sx += l.x * w
      sy += l.y * w
    }
    return { x: sx, y: sy }
  }

  function ringStep(direction: 1 | -1): void {
    load()
    if (!awake()) return
    clock.acc = 0
    pauseUntil = now() + 1200
    const t = lastT ?? 0
    if (direction === 1) {
      tick(t)
      return
    }
    const r = rewind(model)
    if (!r) return
    ticks--
    lit = 0
    tickAt = -Infinity
    notes(r.lit)
  }

  return {
    input,
    step,
    draw(g, env, nodes) {
      load()
      drawCircuit(g, view(env), nodes)
    },
    veil(g, env, nodes) {
      if (!env.night) return
      load()
      veilCircuit(g, view(env), nodes)
    },
    lean,
    ringStep,
    get awake() {
      load()
      return awake()
    },
    tickMs,
    get ticks() {
      return ticks
    },
    get dragging() {
      return gesture?.claimed === true
    },
    get sigil() {
      load()
      return sigil()
    },
    get burning() {
      return woken ? burningOf(model) : 0
    },
  }
}

/** The state of the vessels right now, as a mask (for tests and for drawings that want to mark burning nodes). */
export function burningOf(c: Circuit): number {
  return at(c, 1) & awakeMask(c.wires)
}
