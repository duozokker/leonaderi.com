/**
 * The sound engine: one AudioContext, created on the visitor's first trusted click; sprites fetched and decoded only
 * after that click; tones synthesised in code; one gain bus; voice limits and cooldowns per family; named channels
 * that fade (the sky music has one); a mute preference in localStorage. It never throws when Web Audio, fetch,
 * matchMedia or localStorage are missing.
 *
 * It wires nothing on the page but the mute switch: no hover, no click, no interface cue. A sound plays because a
 * scene asks for it by name. The switch itself is silent.
 *
 * A sound asked for before it can play (no click yet, the context suspended, its sprite still loading) is
 * remembered for its pending window and plays when it can, but only one, only when not scheduled, and before the first
 * click only when it came from a press (a pointerdown less than PRESS_MS before): the bell struck by the click that
 * also unlocks audio is heard; a sound a scroll asked for is not saved up for the first click.
 *
 *   data-sound-toggle   the mute switch (aria-pressed, label "sound on" / "sound off", hidden without Web Audio)
 */
import { fadeParam, playTone, type ToneRecipe } from './tones.ts'

export type Slice = readonly number[] // [offset_ms, duration_ms]

export interface SoundDef {
  /** key of the sprite that holds the slice (a sampled sound) */
  sprite?: string
  /** [offset_ms, duration_ms] in the decoded sprite */
  slice?: Slice
  /** a tone made in code (instead of a sprite) */
  tone?: ToneRecipe
  /** linear gain, before the master level */
  gain: number
  /** most voices at once (variants share their family's voices). Default 1. */
  voices?: number
  /** minimum ms between two starts that are not scheduled with `when`. Default 0. */
  cooldownMs?: number
  /** Override the normal wait for a sound that should keep its first request, such as a bell strike. */
  pendingMs?: number
}

export interface EngineOptions {
  /** sprite key -> URL (a file every browser decodes) */
  sprites: Readonly<Record<string, string>>
  /** sound name -> where it is and how loud. Variants of a family are named piano_low, piano_high ... */
  sounds: Readonly<Record<string, SoundDef>>
  /** sprites fetched right after the first click (the others when needed). Default: none. */
  eager?: readonly string[]
  /** the bus level. Default 1. */
  master?: number
  /** localStorage key, per origin. Default "sound". */
  storageKey?: string
  /** toggle labels. Default ["sound on", "sound off"]. */
  labels?: readonly [string, string]
  /** the window to use (tests); default: the global one when there is one */
  window?: Window | undefined
}

export interface PlayOptions {
  /** playbackRate: 2 is an octave up. Default 1. (Sprites only.) */
  rate?: number
  /** extra linear gain on top of the sound's own. Default 1. */
  gain?: number
  /** AudioContext time (seconds) to start at; past or missing means now. A scheduled sound skips the cooldown. */
  when?: number
  /** a named channel (see fade) instead of the bus */
  channel?: string
  /** Whether the request still makes sense when playback can start. */
  valid?: () => boolean
  /** Watch a pending request for cancellation. Return the function that stops watching. */
  watch?: (cancel: () => void) => () => void
}

export interface Engine {
  /** reflect the mute switch inside root (default: document) and let it be clicked. Returns an unbind function. */
  bind(root?: Document | Element): () => void
  /** play a sound if sound is allowed, ready, out of cooldown and under its voice limit. Returns whether it started. */
  play(name: string, opts?: PlayOptions): boolean
  /** AudioContext.currentTime, or null before the first click or without Web Audio */
  now(): number | null
  /** fetch the sprite that holds a sound, if audio is unlocked and it is not there yet */
  prepare(name: string): void
  /** move a channel's level to `to` over `seconds` from wherever it is; remembered until the context exists */
  fade(channel: string, to: number, seconds: number): void
  setEnabled(on: boolean): void
  /** the visitor's preference (true until they switch it off), not a promise that audio is running */
  isEnabled(): boolean
  dispose(): void
}

export const PENDING_MS = 2500
export const BELL_PENDING_MS = 10_000
export const PRESS_MS = 1000
const noop = (): void => {}

/* ------------------------------------------------------------------ pure parts (unit-tested) */

/** the stored preference: on unless "off" was stored; storage that is missing or throws reads as on */
export function readPref(store: Pick<Storage, 'getItem'> | null | undefined, key: string): boolean {
  try {
    return store?.getItem(key) !== 'off'
  } catch {
    return true
  }
}

export function writePref(store: Pick<Storage, 'setItem'> | null | undefined, key: string, on: boolean): void {
  try {
    store?.setItem(key, on ? 'on' : 'off')
  } catch {
    /* private mode, blocked storage: the choice lasts for this page only */
  }
}

/** the family of a sound name: piano_low -> piano; tick_2 -> tick; bell -> bell */
export function familyOf(name: string): string {
  return name.replace(/_(\d+|low|high)$/, '')
}

/** a cooldown table: may this family start now? */
export function createGate() {
  const last = new Map<string, number>()
  return {
    can: (name: string, now: number, ms: number): boolean => ms <= 0 || now - (last.get(name) ?? -Infinity) >= ms,
    did: (name: string, now: number): void => void last.set(name, now),
  }
}

/* ------------------------------------------------------------------ the engine */

type AnyWindow = Window & typeof globalThis & { webkitAudioContext?: typeof AudioContext }
type Pending = { name: string; opts: PlayOptions; at: number; dispose?: () => void }

export function createEngine(o: EngineOptions): Engine {
  const w = ('window' in o ? o.window : typeof window !== 'undefined' ? window : undefined) as AnyWindow | undefined
  const doc = w?.document
  const now = (): number => (w?.performance ? w.performance.now() : Date.now())
  let store: Storage | null = null
  try {
    store = w?.localStorage ?? null
  } catch {
    /* access itself can throw */
  }
  const key = o.storageKey || 'sound'
  const [onLabel, offLabel] = o.labels || ['sound on', 'sound off']
  const master = o.master ?? 1
  const AC = w && (w.AudioContext || w.webkitAudioContext)
  const gate = createGate()
  const active = new Map<string, number>()
  const buffers = new Map<string, AudioBuffer>()
  const loading = new Set<string>()
  const failed = new Map<string, number>()
  const roots = new Set<Document | Element>()
  const channels = new Map<string, GainNode>()
  const wanted = new Map<string, { to: number; seconds: number }>()
  const eager = o.eager ?? []
  let enabled = readPref(store, key)
  let ctx: AudioContext | undefined
  let bus: GainNode | undefined
  let pending: Pending | undefined
  let lastPress = -Infinity

  const available = (): boolean => !!AC
  const allowed = (): boolean => enabled && available()
  const audible = (): boolean => allowed() && !doc?.hidden

  /** the bus follows mute and visibility: quickly down, a little slower up, never a click */
  function follow(): void {
    if (!ctx || !bus) return
    try {
      const t = ctx.currentTime
      const on = audible()
      bus.gain.cancelScheduledValues(t)
      bus.gain.setTargetAtTime(on ? master : 0, t, on ? 0.08 : 0.02)
    } catch {
      /* closed context */
    }
  }

  function channel(id: string): GainNode | undefined {
    const have = channels.get(id)
    if (have || !ctx || !bus) return have
    const g = ctx.createGain()
    g.gain.value = 0
    g.connect(bus)
    channels.set(id, g)
    const want = wanted.get(id)
    if (want) fadeParam(g.gain, ctx.currentTime, want.to, want.seconds)
    return g
  }

  function ready(def: SoundDef): boolean {
    return !!ctx && ctx.state === 'running' && (!!def.tone || (!!def.sprite && buffers.has(def.sprite)))
  }

  function clearPending(): void {
    const p = pending
    pending = undefined
    p?.dispose?.()
  }

  function remember(name: string, opts: PlayOptions, ms: number): void {
    clearPending()
    const p: Pending = { name, opts, at: now() }
    pending = p
    const cancel = (): void => {
      if (pending === p) clearPending()
    }
    const timer = setTimeout(cancel, ms)
    const stop = opts.watch?.(cancel)
    p.dispose = () => {
      clearTimeout(timer)
      stop?.()
    }
    if (pending !== p) p.dispose()
  }

  /** play what was asked for before it could be, if it is still fresh */
  function flush(): void {
    const p = pending
    if (!p) return
    const def = o.sounds[p.name]
    if (!def || now() - p.at >= (def.pendingMs ?? PENDING_MS) || p.opts.valid?.() === false) {
      clearPending()
      return
    }
    if (!ready(def)) return
    clearPending()
    start(p.name, { ...p.opts, when: undefined })
  }

  /** fetch and decode one sprite, once; a failure may be retried after 10 s */
  function load(id: string): void {
    const c = ctx
    const url = o.sprites[id]
    if (!c || !url || c.state !== 'running' || buffers.has(id) || loading.has(id)) return
    if (now() - (failed.get(id) ?? -Infinity) < 10_000) return
    loading.add(id)
    let request: Promise<Response>
    try {
      request = fetch(url)
    } catch {
      loading.delete(id)
      failed.set(id, now())
      return
    }
    request
      .then((r) => {
        if (!r.ok) throw new Error(String(r.status))
        return r.arrayBuffer()
      })
      .then(
        (bytes) =>
          new Promise<AudioBuffer>((res, rej) => {
            const p = c.decodeAudioData(bytes, res, rej) as Promise<AudioBuffer> | undefined
            p?.catch?.(noop)
          }),
      )
      .then(
        (b) => {
          buffers.set(id, b)
          loading.delete(id)
          flush()
        },
        () => {
          loading.delete(id)
          failed.set(id, now())
        },
      )
  }

  /** a trusted click: create the context, resume it, then fetch the eager sprites once and play what waits */
  function unlock(e: Event): void {
    if (!e.isTrusted || !allowed()) return
    if (ctx?.state === 'running' && eager.every((id) => buffers.has(id))) return
    const ua = (typeof navigator !== 'undefined' ? navigator : undefined) as
      | (Navigator & { userActivation?: { isActive: boolean } })
      | undefined
    if (ua?.userActivation && !ua.userActivation.isActive) return // not an activating gesture: wait for the next one
    try {
      if (!ctx && AC) {
        const c = new AC({ latencyHint: 'interactive' })
        const b = c.createGain()
        b.gain.value = audible() ? master : 0
        b.connect(c.destination)
        ctx = c
        bus = b
      }
      if (!ctx) return
      const c = ctx
      const go = (): void => {
        eager.forEach(load)
        const def = pending && o.sounds[pending.name]
        if (def?.sprite) load(def.sprite)
        flush()
      }
      if (c.state === 'running') go()
      else c.resume().then(go, noop)
    } catch {
      /* the page goes on silently */
    }
  }

  function start(name: string, opts: PlayOptions = {}): boolean {
    try {
      const def = o.sounds[name]
      if (!def || !audible() || opts.valid?.() === false) return false
      const scheduled = opts.when !== undefined
      const c = ctx
      if (!c || !bus || !ready(def)) {
        // Not yet: remember one unscheduled request. A scheduled note never waits (late is worse than none), and
        // before the first click only a press may leave one (see the header).
        if (!scheduled && (c || now() - lastPress < PRESS_MS)) {
          const waiting = pending && o.sounds[pending.name]?.pendingMs
          if (!waiting || !pending || now() - pending.at >= waiting || pending.opts.valid?.() === false) {
            remember(name, opts, def.pendingMs ?? PENDING_MS)
          }
          if (c && def.sprite) load(def.sprite)
        }
        return false
      }
      const t = now()
      const family = familyOf(name) // variants share their family's voices and cooldown
      const limits = o.sounds[family] ?? def
      // a tone keeps its cooldown even when scheduled: the ring may be turned as fast as it likes
      const gated = !scheduled || !!def.tone
      if (gated && !gate.can(family, t, limits.cooldownMs ?? 0)) return false
      if ((active.get(family) ?? 0) >= (limits.voices ?? 1)) return false
      const out = (opts.channel && channel(opts.channel)) || bus
      const gain = def.gain * (opts.gain === undefined || !(opts.gain >= 0) ? 1 : opts.gain)
      const at = scheduled ? Math.max(opts.when ?? 0, c.currentTime) : c.currentTime
      let ended = false
      const done = (): void => {
        if (ended) return
        ended = true
        active.set(family, Math.max(0, (active.get(family) ?? 1) - 1))
      }
      active.set(family, (active.get(family) ?? 0) + 1)
      if (def.tone) {
        playTone(c, out, def.tone, at, { gain, onEnded: done })
      } else {
        const buf = buffers.get(def.sprite ?? '')
        const [off = 0, dur = 0] = def.slice ?? []
        const s = c.createBufferSource()
        const g = c.createGain()
        s.buffer = buf ?? null
        s.playbackRate.value = opts.rate && opts.rate > 0 ? opts.rate : 1
        g.gain.value = gain
        s.connect(g)
        g.connect(out)
        s.onended = () => {
          done()
          try {
            s.disconnect()
            g.disconnect()
          } catch {
            /* already */
          }
        }
        s.start(at, off / 1000, dur / 1000)
      }
      if (gated) gate.did(family, t)
      return true
    } catch {
      return false
    }
  }

  function reflect(): void {
    roots.forEach((root) => {
      root.querySelectorAll('[data-sound-toggle]').forEach((el) => {
        const on = allowed()
        const text = on ? onLabel : offLabel
        ;(el as HTMLElement).hidden = !available()
        el.setAttribute('aria-pressed', String(on))
        el.setAttribute('data-sound-state', on ? 'on' : 'off')
        const label = el.querySelector('[data-sound-label]')
        if (label) label.textContent = text
        else if (!el.children.length) el.textContent = text
        else el.setAttribute('aria-label', text)
      })
    })
  }

  function setEnabled(on: boolean): void {
    enabled = on
    writePref(store, key, on)
    if (!on) clearPending()
    follow()
    reflect()
  }

  /* listeners: the mute switch, the unlocking click, presses, visibility */

  function onClick(e: Event): void {
    if (!e.isTrusted) return
    const t = e.target as Element | null
    const el = t && t.closest ? t.closest('[data-sound-toggle]') : null
    if (!el) return
    setEnabled(!enabled)
    if (enabled) unlock(e) // and nothing is played: the switch is silent
  }

  function onPress(e: Event): void {
    if (e.isTrusted) lastPress = now()
  }

  // A click and nothing else unlocks: a key press or a pointer going down (a scroll, a text selection, a Tab) must
  // not create the audio context or fetch a sprite. A control activated from the keyboard arrives as a click too.
  // The listener stays: a later click also resumes a context the system has suspended.
  const onVisible = (): void => {
    if (doc?.hidden) clearPending()
    follow()
  }

  if (doc) {
    doc.addEventListener('click', unlock, true)
    doc.addEventListener('visibilitychange', onVisible)
    doc.addEventListener('pointerdown', onPress, true)
  }

  return {
    bind(root?: Document | Element): () => void {
      const r = root || doc
      if (!r) return noop
      roots.add(r)
      r.addEventListener('click', onClick, true)
      reflect()
      return () => {
        roots.delete(r)
        r.removeEventListener('click', onClick, true)
      }
    },
    play: (name, opts) => start(name, opts),
    prepare(name: string): void {
      const sprite = o.sounds[name]?.sprite
      if (sprite && ctx?.state === 'running' && allowed()) load(sprite)
    },
    fade(id: string, to: number, seconds: number): void {
      wanted.set(id, { to, seconds })
      try {
        const g = channels.get(id)
        if (g && ctx) fadeParam(g.gain, ctx.currentTime, to, seconds)
        else channel(id)
      } catch {
        /* closed context */
      }
    },
    now: () => {
      try {
        return ctx ? ctx.currentTime : null
      } catch {
        return null
      }
    },
    setEnabled,
    isEnabled: () => enabled,
    dispose(): void {
      if (doc) {
        doc.removeEventListener('click', unlock, true)
        doc.removeEventListener('visibilitychange', onVisible)
        doc.removeEventListener('pointerdown', onPress, true)
      }
      roots.forEach((r) => r.removeEventListener('click', onClick, true))
      roots.clear()
      clearPending()
      ctx?.close().catch(noop)
      ctx = undefined
      bus = undefined
      buffers.clear()
      loading.clear()
      active.clear()
      channels.clear()
      wanted.clear()
    },
  }
}
