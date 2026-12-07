import { readFileSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import palette from '../src/sound/palette.json'
import { SOUND_NAMES, paletteOptions, pentatonic, pianoSample, semitones } from '../src/sound/index.ts'
import {
  BITTER,
  GAIN_CEILING,
  HIGHEST,
  LOW,
  PHRASE_MAX,
  REST_MAX,
  REST_MIN,
  createAmbient,
  createComposer,
  mulberry32,
  pitchSet,
} from '../src/sound/ambient.ts'
import {
  createCooldowns,
  createUiSound,
  familyOf,
  pickVariant,
  readPref,
  roleOf,
  variantsByRole,
  writePref,
  type UiSoundOptions,
} from '../src/sound/ui-sound.ts'
const root = resolve(import.meta.dirname, '..')
type Sprite = { file: string; bytes: number; duration_ms: number; map: Record<string, number[]> }
const sprites = palette.sprites as unknown as Record<string, Sprite>

/** duration in ms of a PCM WAV file, read from its chunks */
function wavDurationMs(buf: Buffer): number {
  const rate = buf.readUInt32LE(24)
  const blockAlign = buf.readUInt16LE(32)
  for (let i = 12; i + 8 <= buf.length; ) {
    const id = buf.toString('ascii', i, i + 4)
    const size = buf.readUInt32LE(i + 4)
    if (id === 'data') return (size / blockAlign / rate) * 1000
    i += 8 + size + (size % 2)
  }
  throw new Error('no data chunk')
}

type Measured = { duration_ms: number; peak_dbfs: number; lufs: number; centroid_hz: number; made: string; design: string }
const sounds = palette.sounds as unknown as Record<string, Measured>
const PIANO_SAMPLES = ['piano_low', 'piano_high']
const SLICES = [...SOUND_NAMES, ...PIANO_SAMPLES].sort()

describe('palette', () => {
  it('has a slice and a gain for every sound name (and the two extra piano samples), and nothing else', () => {
    const slices = new Set(Object.values(sprites).flatMap((s) => Object.keys(s.map)))
    expect([...slices].sort()).toEqual(SLICES)
    for (const name of SLICES) {
      const gain = (palette.gains as Record<string, number>)[name]
      expect(gain, name).toBeGreaterThan(0)
      expect(gain, name).toBeLessThanOrEqual(1)
      expect(sounds[name], name).toBeDefined()
    }
    expect(Object.keys(palette.gains).sort()).toEqual(SLICES)
    expect(Object.keys(palette.piano_samples).sort()).toEqual(['piano', ...PIANO_SAMPLES].sort())
  })

  it('keeps every slice inside its sprite, in order, without overlap', () => {
    for (const [id, sprite] of Object.entries(sprites)) {
      const slices = Object.entries(sprite.map).sort((a, b) => (a[1][0] ?? 0) - (b[1][0] ?? 0))
      let end = 0
      for (const [name, [offset = -1, duration = -1]] of slices) {
        expect(offset, `${id}/${name} offset`).toBeGreaterThanOrEqual(0)
        expect(duration, `${id}/${name} duration`).toBeGreaterThan(0)
        expect(offset, `${id}/${name} starts before the previous slice ends`).toBeGreaterThanOrEqual(end)
        end = offset + duration
        expect(end, `${id}/${name} ends after the sprite`).toBeLessThanOrEqual(sprite.duration_ms)
      }
    }
  })

  it('matches the files on disk and the byte budget', () => {
    const ui = sprites.ui!
    const scene = sprites.scene!
    const uiFile = readFileSync(resolve(root, 'public/sound', ui.file))
    expect(uiFile.length).toBe(ui.bytes)
    expect(Math.abs(wavDurationMs(uiFile) - ui.duration_ms)).toBeLessThan(2)
    expect(statSync(resolve(root, 'public/sound', scene.file)).size).toBe(scene.bytes)
    expect(ui.bytes).toBeLessThan(80_000)
    expect(ui.bytes + scene.bytes).toBeLessThan(600_000)
    // 80 kbps CBR, so the file length says how long it is (within an MP3 frame or two)
    expect(Math.abs((scene.bytes * 8) / 80 - scene.duration_ms)).toBeLessThan(150)
  })

  it('keeps 150 ms of silence between scene sounds, so MP3 padding cannot bleed', () => {
    const slices = Object.values(sprites.scene!.map).sort((a, b) => (a[0] ?? 0) - (b[0] ?? 0))
    for (let i = 1; i < slices.length; i++) {
      const prev = slices[i - 1]!
      expect((slices[i]![0] ?? 0) - ((prev[0] ?? 0) + (prev[1] ?? 0))).toBeGreaterThanOrEqual(150)
    }
  })

  it('records how every sound was made', () => {
    for (const name of SLICES) {
      expect(sounds[name]!.design, name).toMatch(/\//)
      expect(sounds[name]!.made, name).toMatch(/^(earshot make |tools\/sound\/build\.py )/)
    }
  })

  it('lasts as long as it should', () => {
    const d = (n: string) => sounds[n]!.duration_ms
    for (const n of ['tick_1', 'tick_2', 'tick_3']) expect(d(n)).toBeLessThanOrEqual(40)
    expect(d('clack')).toBeLessThanOrEqual(120)
    for (const n of ['select', 'toggle']) expect(d(n)).toBeLessThanOrEqual(180)
    for (const n of ['piano', ...PIANO_SAMPLES]) {
      expect(d(n), n).toBeGreaterThanOrEqual(5000)
      expect(d(n), n).toBeLessThanOrEqual(8000)
    }
    expect(d('bell')).toBeGreaterThanOrEqual(4000)
    expect(d('bell')).toBeLessThanOrEqual(7000)
    expect(d('rocket')).toBeGreaterThanOrEqual(2500)
    expect(d('rocket')).toBeLessThanOrEqual(4000)
    expect(d('train')).toBeGreaterThanOrEqual(3000)
    expect(d('train')).toBeLessThanOrEqual(5000)
  })

  it('is quiet: nothing peaks above -12 dBFS, the ticks sit far under the piano, the pianos match', () => {
    for (const name of SLICES) expect(sounds[name]!.peak_dbfs, name).toBeLessThanOrEqual(-12)
    for (const n of ['tick_1', 'tick_2', 'tick_3']) {
      expect(sounds[n]!.peak_dbfs, n).toBeLessThanOrEqual(sounds.piano!.peak_dbfs - 12)
      expect(sounds[n]!.lufs, n).toBeLessThanOrEqual(sounds.piano!.lufs - 20)
      expect(sounds[n]!.centroid_hz, n).toBeGreaterThan(2500) // bright, metallic
    }
    for (const n of PIANO_SAMPLES) expect(Math.abs(sounds[n]!.lufs - sounds.piano!.lufs), n).toBeLessThanOrEqual(1)
  })
})

describe('pure parts', () => {
  it('never repeats a variant', () => {
    for (let i = 0; i < 50; i++) expect(pickVariant(3, 1)).not.toBe(1)
    expect(pickVariant(1, 0)).toBe(0)
  })

  it('reads a family and a role from a name', () => {
    expect(familyOf('tick_2')).toBe('tick')
    expect(familyOf('piano_low')).toBe('piano_low')
    expect(roleOf('tick_2')).toBe('hover')
    expect(roleOf('select')).toBe('select')
    expect(roleOf('toggle')).toBe('toggle')
    expect(roleOf('clack')).toBeUndefined()
    expect(roleOf('piano')).toBeUndefined()
    expect(variantsByRole(['tick_2', 'tick_1', 'bell', 'select'])).toEqual({ hover: ['tick_1', 'tick_2'], select: ['select'] })
  })

  it('cools hover down per element and per region, actions globally', () => {
    const cd = createCooldowns(250, 110, 150)
    const a = {}
    const b = {}
    expect(cd.canHover(a, null, 0)).toBe(true)
    cd.didHover(a, null, 0)
    expect(cd.canHover(b, null, 50)).toBe(false) // same region
    expect(cd.canHover(b, null, 120)).toBe(true)
    expect(cd.canHover(a, null, 120)).toBe(false) // same element
    expect(cd.canHover(a, null, 260)).toBe(true)
    expect(cd.canAct(0)).toBe(true)
    cd.didAct(0)
    expect(cd.canAct(100)).toBe(false)
    expect(cd.canAct(150)).toBe(true)
  })

  it('maps pentatonic steps to playback rates from the piano\'s A3', () => {
    expect(pentatonic(0)).toBe(1)
    expect(pentatonic(5)).toBeCloseTo(2)
    expect(pentatonic(-5)).toBeCloseTo(0.5)
    expect(pentatonic(3)).toBeCloseTo(semitones(7))
    expect(palette.piano_base.hz).toBe(220)
  })

  it('picks the nearest piano sample, so no note moves more than about nine semitones', () => {
    expect(pianoSample(1)).toEqual({ name: 'piano', rate: 1 })
    expect(pianoSample(semitones(-9)).name).toBe('piano_low')
    expect(pianoSample(semitones(-9)).rate).toBeCloseTo(1)
    expect(pianoSample(semitones(15)).name).toBe('piano_high')
    expect(pianoSample(semitones(15)).rate).toBeCloseTo(1)
    expect(pianoSample(semitones(-14)).rate).toBeCloseTo(semitones(-5))
    expect(pianoSample(0).name).toBe('piano') // nonsense rates play the note itself
    for (let st = -15; st <= 24; st++) {
      const s = pianoSample(semitones(st))
      expect(Math.abs(12 * Math.log2(s.rate)), `${st}`).toBeLessThanOrEqual(st > 15 ? st - 15 + 0.01 : 7.6)
    }
    for (let step = -5; step <= 10; step++) {
      const s = pianoSample(pentatonic(step))
      expect(Math.abs(12 * Math.log2(s.rate)), `step ${step}`).toBeLessThanOrEqual(9.01)
    }
  })

  it('turns a palette into engine options', () => {
    const o = paletteOptions(palette as never, '/')
    expect(o.sprites).toEqual({ ui: '/sound/ui.wav', scene: '/sound/scene.mp3' })
    expect(Object.keys(o.sounds).sort()).toEqual(SLICES)
    expect(o.sounds.tick_1?.voices).toBe(2)
    expect(o.sounds.tick_3?.cooldownMs).toBe(45)
    expect(o.sounds.bell?.sprite).toBe('scene')
    expect(o.sounds.piano_low?.voices).toBe(6)
  })
})

describe('sky music: the composer', () => {
  const PITCHES = new Set(pitchSet())
  const run = (seed: number, n: number) => {
    const c = createComposer(mulberry32(seed))
    return Array.from({ length: n }, () => c.next())
  }

  it('stays in F# Dorian (with its one bitter G), in the register, under the gain ceiling', () => {
    for (let seed = 1; seed <= 40; seed++) {
      for (const p of run(seed, 60)) {
        expect(p.notes.length, p.motif).toBeGreaterThanOrEqual(1)
        expect(p.notes.length, p.motif).toBeLessThanOrEqual(5)
        let t = 0
        for (const n of p.notes) {
          expect(PITCHES.has(n.pitch), `${p.motif} ${n.pitch}`).toBe(true)
          expect(n.pitch).toBeGreaterThanOrEqual(LOW)
          expect(n.pitch).toBeLessThanOrEqual(HIGHEST)
          expect(n.gain).toBeGreaterThan(0)
          expect(n.gain).toBeLessThanOrEqual(GAIN_CEILING)
          expect(n.time).toBeGreaterThanOrEqual(t)
          expect(n.time).toBeLessThanOrEqual(PHRASE_MAX)
          t = n.time
        }
        expect(p.rest).toBeGreaterThanOrEqual(REST_MIN)
        expect(p.rest).toBeLessThanOrEqual(REST_MAX)
      }
    }
    expect([...PITCHES].every((p) => p === BITTER || [0, 2, 3, 5, 7, 9, 10].includes((p - 54 + 120) % 12))).toBe(true)
  })

  it('sounds composed: no motif twice in a row, the bitter G always falls to F#, a resolution follows it', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const ps = run(seed, 80)
      for (let i = 1; i < ps.length; i++) {
        expect(ps[i]!.motif).not.toBe(ps[i - 1]!.motif)
        if (['bitter', 'turn', 'ask'].includes(ps[i - 1]!.motif)) expect(['home', 'fall', 'deep', 'fifth', 'open']).toContain(ps[i]!.motif)
        if (ps[i - 1]!.motif === 'five') expect(ps[i]!.notes.length).toBeLessThanOrEqual(2)
      }
      for (const p of ps) {
        p.notes.forEach((n, i) => {
          if (n.pitch === BITTER) expect((p.notes[i + 1]!.pitch - 54 + 120) % 12).toBe(0)
        })
      }
    }
  })

  it('is the same for the same seed and different for another, and uses many motifs', () => {
    expect(run(7, 20)).toEqual(run(7, 20))
    expect(run(7, 20)).not.toEqual(run(8, 20))
    expect(new Set(run(3, 200).map((p) => p.motif)).size).toBeGreaterThanOrEqual(10)
  })

  it('is mostly silence', () => {
    const ps = run(11, 100)
    const sounding = ps.reduce((s, p) => s + (p.notes.at(-1)?.time ?? 0), 0)
    const silent = ps.reduce((s, p) => s + p.rest, 0)
    expect(silent / (silent + sounding)).toBeGreaterThan(0.8)
  })
})

describe('sky music: the player', () => {
  function clock() {
    let t = 0
    let id = 0
    const q = new Map<number, { at: number; fn: () => void }>()
    return {
      setTimeout: (fn: () => void, ms: number) => (q.set(++id, { at: t + ms, fn }), id),
      clearTimeout: (i: unknown) => void q.delete(i as number),
      pending: () => q.size,
      /** advance the clock by ms, running due timers in order */
      advance(ms: number) {
        const end = t + ms
        for (;;) {
          const due = [...q.entries()].filter(([, v]) => v.at <= end).sort((a, b) => a[1].at - b[1].at)[0]
          if (!due) break
          q.delete(due[0])
          t = due[1].at
          due[1].fn()
        }
        t = end
      },
      now: () => t / 1000,
    }
  }

  function setup(opts: { clockNull?: boolean; enabled?: boolean } = {}) {
    const c = clock()
    const notes: { rate: number; gain: number; when: number }[] = []
    let enabled = opts.enabled ?? true
    const prepare = vi.fn()
    const amb = createAmbient({
      note: (rate, gain, when) => (notes.push({ rate, gain, when }), true),
      now: () => (opts.clockNull ? null : c.now()),
      enabled: () => enabled,
      prepare,
      rnd: mulberry32(5),
      firstIn: 1,
      setTimeout: c.setTimeout,
      clearTimeout: c.clearTimeout,
    })
    return { c, notes, amb, prepare, setEnabled: (on: boolean) => void (enabled = on) }
  }

  it('starts once, plays scheduled piano notes slightly ahead of time, quietly', () => {
    const { c, notes, amb, prepare } = setup()
    amb.start()
    amb.start()
    expect(c.pending()).toBe(1)
    c.advance(120_000)
    expect(notes.length).toBeGreaterThan(5)
    expect(prepare).toHaveBeenCalled()
    for (const n of notes) {
      expect(n.gain).toBeLessThanOrEqual(GAIN_CEILING)
      expect(n.when).toBeGreaterThan(0)
      const midi = 57 + 12 * Math.log2(n.rate)
      expect(Math.abs(midi - Math.round(midi))).toBeLessThan(1e-9)
    }
  })

  it('stops without cutting: nothing new after stop, and start again works', () => {
    const { c, notes, amb } = setup()
    amb.start()
    c.advance(30_000)
    const count = notes.length
    amb.stop()
    amb.stop()
    expect(amb.isRunning()).toBe(false)
    expect(c.pending()).toBe(0)
    c.advance(120_000)
    expect(notes.length).toBe(count)
    amb.start()
    c.advance(60_000)
    expect(notes.length).toBeGreaterThan(count)
  })

  it('plays nothing before the first click or with sound off', () => {
    const before = setup({ clockNull: true })
    before.amb.start()
    before.c.advance(120_000)
    expect(before.notes.length).toBe(0)
    const off = setup({ enabled: false })
    off.amb.start()
    off.c.advance(120_000)
    expect(off.notes.length).toBe(0)
  })
})

/* ------------------------------------------------------------------ fakes (no real audio) */

type Listener = (e: unknown) => void

function fakeStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial))
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
  }
}

function fakeDocument() {
  const listeners = new Map<string, Set<Listener>>()
  const button = {
    hidden: false,
    textContent: '',
    children: [] as unknown[],
    attrs: new Map<string, string>(),
    setAttribute(k: string, v: string) {
      this.attrs.set(k, v)
    },
    getAttribute(k: string) {
      return this.attrs.get(k) ?? null
    },
    hasAttribute: (k: string) => k === 'data-sound-toggle',
    querySelector: () => null,
  }
  return {
    hidden: false,
    button,
    listeners,
    addEventListener(type: string, fn: Listener) {
      if (!listeners.has(type)) listeners.set(type, new Set())
      listeners.get(type)!.add(fn)
    },
    removeEventListener(type: string, fn: Listener) {
      listeners.get(type)?.delete(fn)
    },
    querySelectorAll: (sel: string) => (sel === '[data-sound-toggle]' ? [button] : []),
    fire(type: string, event: Record<string, unknown> = {}) {
      for (const fn of [...(listeners.get(type) ?? [])]) fn({ type, isTrusted: true, ...event })
    },
  }
}

/** a click target that is not a sound control (or is the mute button) */
const plain = { closest: () => null, matches: () => false }

function fakeAudio() {
  const created: FakeContext[] = []
  class FakeSource {
    buffer: unknown
    playbackRate = { value: 1 }
    started: number[] | undefined
    onended: (() => void) | null = null
    connect() {}
    disconnect() {}
    start(...args: number[]) {
      this.started = args
    }
  }
  class FakeContext {
    state = 'running'
    currentTime = 5
    destination = {}
    sources: FakeSource[] = []
    constructor() {
      created.push(this)
    }
    createGain() {
      return { gain: { value: 1, cancelScheduledValues() {}, setTargetAtTime() {} }, connect() {}, disconnect() {} }
    }
    createBufferSource() {
      const s = new FakeSource()
      this.sources.push(s)
      return s
    }
    decodeAudioData(_bytes: ArrayBuffer, ok: (b: unknown) => void) {
      ok({ duration: 10 })
      return Promise.resolve({ duration: 10 })
    }
    resume() {
      return Promise.resolve()
    }
    close() {
      return Promise.resolve()
    }
  }
  return { FakeContext, created }
}

const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve()
}

function engineWith(win: Record<string, unknown>, extra: Partial<UiSoundOptions> = {}) {
  const base = paletteOptions(palette as never, '/')
  return createUiSound({ ...base, window: win as unknown as Window, ...extra })
}

afterEach(() => vi.unstubAllGlobals())

describe('without Web Audio', () => {
  it('does nothing and does not throw when there is no window', () => {
    const e = createUiSound({ ...paletteOptions(palette as never), window: undefined })
    expect(() => {
      const unbind = e.bind()
      unbind()
      e.setEnabled(false)
      e.setEnabled(true)
      e.dispose()
    }).not.toThrow()
    expect(e.play('bell')).toBe(false)
    expect(e.play('tick_1', { when: 1 })).toBe(false)
    expect(e.now()).toBeNull()
  })

  it('does nothing and does not throw when AudioContext is undefined', () => {
    const doc = fakeDocument()
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    const e = engineWith({ document: doc, localStorage: fakeStorage(), AudioContext: undefined, performance })
    expect(() => {
      e.bind(doc as unknown as Document)
      doc.fire('click', { target: plain })
      doc.fire('pointerenter', { target: plain })
      doc.fire('visibilitychange')
    }).not.toThrow()
    expect(e.play('bell')).toBe(false)
    expect(e.play('piano', { when: 2, rate: 1.5, gain: 0.5 })).toBe(false)
    expect(e.now()).toBeNull()
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(doc.button.hidden).toBe(true) // the switch hides itself
    expect(() => e.dispose()).not.toThrow()
  })

  it('survives storage and matchMedia that throw', () => {
    const doc = fakeDocument()
    const win = {
      document: doc,
      get localStorage(): Storage {
        throw new Error('blocked')
      },
      matchMedia() {
        throw new Error('nope')
      },
    }
    const e = engineWith(win)
    expect(() => e.setEnabled(false)).not.toThrow()
    expect(e.isEnabled()).toBe(false)
  })
})

describe('the mute preference', () => {
  it('round-trips through a fake localStorage', () => {
    const store = fakeStorage()
    expect(readPref(store, 'sound')).toBe(true) // on by default
    writePref(store, 'sound', false)
    expect(store.data.get('sound')).toBe('off')
    expect(readPref(store, 'sound')).toBe(false)
    writePref(store, 'sound', true)
    expect(store.data.get('sound')).toBe('on')
    expect(readPref(store, 'sound')).toBe(true)
    expect(readPref(null, 'sound')).toBe(true)
    expect(readPref({ getItem: () => { throw new Error('x') } }, 'sound')).toBe(true)
  })

  it('is stored by the engine and read by the next one', () => {
    const store = fakeStorage()
    const first = engineWith({ document: fakeDocument(), localStorage: store })
    expect(first.isEnabled()).toBe(true)
    first.setEnabled(false)
    expect(store.data.get('sound')).toBe('off')
    const second = engineWith({ document: fakeDocument(), localStorage: store })
    expect(second.isEnabled()).toBe(false)
    second.setEnabled(true)
    expect(engineWith({ document: fakeDocument(), localStorage: store }).isEnabled()).toBe(true)
  })

  it('shows the state on the switch', () => {
    const { FakeContext } = fakeAudio()
    const doc = fakeDocument()
    const e = engineWith({ document: doc, localStorage: fakeStorage(), AudioContext: FakeContext, performance })
    e.bind(doc as unknown as Document)
    expect(doc.button.hidden).toBe(false)
    expect(doc.button.textContent).toBe('sound on')
    expect(doc.button.getAttribute('aria-pressed')).toBe('true')
    e.setEnabled(false)
    expect(doc.button.textContent).toBe('sound off')
    expect(doc.button.getAttribute('aria-pressed')).toBe('false')
  })
})

describe('with a fake AudioContext', () => {
  function setup() {
    const { FakeContext, created } = fakeAudio()
    const doc = fakeDocument()
    const fetchSpy = vi.fn(async (url: string) => ({ ok: url.length > 0, arrayBuffer: async () => new ArrayBuffer(8) }))
    vi.stubGlobal('fetch', fetchSpy)
    const e = engineWith({ document: doc, localStorage: fakeStorage(), AudioContext: FakeContext, performance })
    e.bind(doc as unknown as Document)
    return { e, doc, created, fetchSpy }
  }

  it('creates and fetches nothing before the first click, and only ui.wav after it', async () => {
    const { e, doc, created, fetchSpy } = setup()
    expect(e.play('tick_1')).toBe(false)
    expect(e.now()).toBeNull()
    doc.fire('visibilitychange')
    doc.fire('pointerdown', { target: plain })
    expect(created.length).toBe(0)
    expect(fetchSpy).not.toHaveBeenCalled()
    doc.fire('click', { target: plain, isTrusted: false })
    expect(created.length).toBe(0) // a script's click does not count
    doc.fire('click', { target: plain })
    await flush()
    expect(created.length).toBe(1)
    expect(fetchSpy.mock.calls.map((c) => c[0])).toEqual(['/sound/ui.wav'])
    expect(e.now()).toBe(5)
  })

  it('fetches scene.mp3 only when a scene sound is first asked for, then plays it', async () => {
    const { e, doc, created, fetchSpy } = setup()
    doc.fire('click', { target: plain })
    await flush()
    expect(e.play('bell')).toBe(false) // not there yet
    expect(fetchSpy.mock.calls.map((c) => c[0])).toEqual(['/sound/ui.wav', '/sound/scene.mp3'])
    await flush()
    expect(created[0]!.sources.length).toBe(1) // the remembered request played once the file arrived
    e.play('piano')
    expect(fetchSpy).toHaveBeenCalledTimes(2)
  })

  it('schedules on the context clock and limits voices per family', async () => {
    const { e, doc, created } = setup()
    doc.fire('click', { target: plain })
    await flush()
    const c = created[0]!
    expect(e.play('tick_1', { when: 7.5 })).toBe(true)
    expect(c.sources[0]!.started?.[0]).toBe(7.5)
    expect(e.play('tick_2', { when: 1 })).toBe(true) // in the past: now
    expect(c.sources[1]!.started?.[0]).toBe(5)
    expect(e.play('tick_3', { when: 8 })).toBe(false) // the variants share two voices
    c.sources[0]!.onended?.()
    expect(e.play('tick_3', { when: 8.1 })).toBe(true)
    // another family has voices of its own
    expect(e.play('clack', { when: 8 })).toBe(true)
    const [offset, duration] = (palette.sprites.ui.map as Record<string, number[]>).clack!
    expect(c.sources.at(-1)!.started?.slice(1)).toEqual([offset! / 1000, duration! / 1000])
  })

  it('detunes ticks a little and gives ticks played by code only their family cooldown', async () => {
    const { e, doc, created } = setup()
    doc.fire('click', { target: plain })
    await flush()
    const c = created[0]!
    expect(e.play('tick_1')).toBe(true)
    const rate = c.sources[0]!.playbackRate.value
    expect(Math.abs(1200 * Math.log2(rate))).toBeLessThanOrEqual(18)
    expect(e.play('tick_2')).toBe(false) // inside the 45 ms cooldown of the family
    expect(e.play('select')).toBe(true) // the action cooldown is not the ticks'
  })

  it('applies rate, and the cooldown of unscheduled sounds', async () => {
    const { e, doc, created } = setup()
    doc.fire('click', { target: plain })
    await flush()
    await flush()
    e.play('bell')
    await flush()
    const c = created[0]!
    expect(e.play('piano', { rate: pentatonic(2) })).toBe(true)
    expect(c.sources.at(-1)!.playbackRate.value).toBeCloseTo(pentatonic(2))
    expect(e.play('piano')).toBe(false) // inside its 250 ms cooldown
    expect(e.play('piano', { when: 6 })).toBe(true) // a scheduled note skips it
  })

  it('plays nothing when muted or when the tab is hidden', async () => {
    const { e, doc } = setup()
    doc.fire('click', { target: plain })
    await flush()
    expect(e.play('tick_1')).toBe(true)
    doc.hidden = true
    expect(e.play('clack', { when: 6 })).toBe(false)
    doc.hidden = false
    e.setEnabled(false)
    expect(e.play('clack', { when: 6 })).toBe(false)
    e.setEnabled(true)
    expect(e.play('clack', { when: 6 })).toBe(true)
  })

  it('fires an interface cue for a control with data-sound="select"', async () => {
    const { e, doc, created } = setup()
    doc.fire('click', { target: plain })
    await flush()
    const link = {
      tagName: 'A',
      closest: () => link,
      matches: (sel: string) => sel === '[data-sound~="select"]',
      hasAttribute: () => false,
    }
    doc.fire('click', { target: link })
    expect(created[0]!.sources.length).toBe(1)
    const [offset, duration] = (palette.sprites.ui.map as Record<string, number[]>).select!
    expect(created[0]!.sources[0]!.started?.slice(1)).toEqual([offset! / 1000, duration! / 1000])
    doc.fire('click', { target: link }) // inside the 150 ms action cooldown
    expect(created[0]!.sources.length).toBe(1)
    expect(e.isEnabled()).toBe(true)
  })
})
