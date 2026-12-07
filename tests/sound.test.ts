import { readFileSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import palette from '../src/sound/palette.json'
import { RING_NAMES, SOUND_NAMES, paletteOptions, pianoSample, resolveName, semitones } from '../src/sound/index.ts'
import {
  BITTER,
  ENTRY,
  FIRST_MAX,
  FIRST_MIN,
  GAIN_CEILING,
  HIGHEST,
  LOW,
  PHRASE_MAX,
  REST_MAX,
  REST_MIN,
  createAmbient,
  createComposer,
  entryGain,
  mulberry32,
  pitchSet,
} from '../src/sound/ambient.ts'
import { BELL_PENDING_MS, PENDING_MS, PRESS_MS, createEngine, createGate, familyOf, readPref, writePref, type EngineOptions } from '../src/sound/engine.ts'
import {
  AMBIENT_FADE_IN,
  AMBIENT_FADE_OUT,
  SKY_DWELL_MS,
  SKY_FILL,
  SKY_LEAVE,
  createSkyGate,
  skyFill,
} from '../src/sound/sky-gate.ts'
import { STONE_MS, TONES, envelope, envelopeAt, fadeCurve, partialAmps } from '../src/sound/tones.ts'
import { createCircuitVoice } from '../src/circuit/sound.ts'

const root = resolve(import.meta.dirname, '..')
type Sprite = { file: string; bytes: number; duration_ms: number; map: Record<string, number[]> }
const sprites = palette.sprites as unknown as Record<string, Sprite>
type Measured = { duration_ms: number; peak_dbfs: number; lufs: number; centroid_hz: number; made: string; design: string }
const sounds = palette.sounds as unknown as Record<string, Measured>
const gains = palette.gains as Record<string, number>
const SLICES = ['bell', 'piano', 'piano_high', 'piano_low']
const db = (x: number): number => 20 * Math.log10(x)

describe('what may sound', () => {
  it('is four sounds: the ring, the circuit waking, the bell, and the piano of the sky music', () => {
    expect([...SOUND_NAMES].sort()).toEqual(['bell', 'piano', 'stone', 'wake'])
    // nothing of the old interface layer is left
    for (const name of ['tick', 'select', 'toggle', 'train', 'chime']) expect(resolveName(name), name).toBeUndefined()
    expect(resolveName('select')).toBeUndefined()
  })

  it("plays the ring's old names (tick_1..3 on a tooth, clack on letting go) as one stone", () => {
    for (const n of ['tick_1', 'tick_2', 'tick_3', 'clack']) expect(resolveName(n), n).toBe('stone')
    expect(Object.keys(RING_NAMES).sort()).toEqual(['clack', 'tick_1', 'tick_2', 'tick_3'])
    expect(resolveName('bell')).toBe('bell') // the cathedral's name stays
  })

  it('wires no sound to reading: no hover, no link or button click, no city coming into view', () => {
    const main = readFileSync(resolve(root, 'src/main.ts'), 'utf8')
    expect(main).not.toMatch(/pointerover|pointerenter|mouseover|mouseenter/)
    expect(main).not.toMatch(/play\(\s*['"`](tick|select|toggle|piano|clack)/)
    expect(main).not.toMatch(/pentatonic|CITIES|arrived/)
    expect(main).not.toMatch(/addEventListener\(\s*['"]click/)
    const engine = readFileSync(resolve(root, 'src/sound/engine.ts'), 'utf8')
    expect(engine).not.toMatch(/pointerenter|data-sound~=/)
    const html = readFileSync(resolve(root, 'index.html'), 'utf8')
    expect(html).not.toMatch(/data-sound="/)
  })

  it('starts the sky music through the gate, with no timer or threshold of its own', () => {
    const main = readFileSync(resolve(root, 'src/main.ts'), 'utf8')
    expect(main).toMatch(/createSkyGate\(\{ start: sound\.startAmbient, stop: sound\.stopAmbient \}\)/)
    expect(main).not.toMatch(/0\.6\b|4000/)
  })
})

describe('palette', () => {
  it('has a slice and a gain for every sampled sound (and the two extra piano samples), and nothing else', () => {
    const slices = new Set(Object.values(sprites).flatMap((s) => Object.keys(s.map)))
    expect([...slices].sort()).toEqual(SLICES)
    expect(Object.keys(sprites)).toEqual(['scene']) // ui.wav is gone
    for (const name of SLICES) {
      expect(gains[name], name).toBeGreaterThan(0)
      expect(gains[name], name).toBeLessThanOrEqual(1)
      expect(sounds[name], name).toBeDefined()
    }
    expect(Object.keys(gains).sort()).toEqual(SLICES)
    expect(Object.keys(palette.piano_samples).sort()).toEqual(['piano', 'piano_high', 'piano_low'])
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

  it('matches the file on disk and the byte budget', () => {
    const scene = sprites.scene!
    expect(statSync(resolve(root, 'public/sound', scene.file)).size).toBe(scene.bytes)
    expect(scene.bytes).toBeLessThan(400_000)
    // 80 kbps CBR, so the file length says how long it is (within an MP3 frame or two)
    expect(Math.abs((scene.bytes * 8) / 80 - scene.duration_ms)).toBeLessThan(150)
    expect(() => statSync(resolve(root, 'public/sound/ui.wav'))).toThrow()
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
      expect(sounds[name]!.made, name).toMatch(/^earshot make /)
    }
  })

  it('lasts as long as it should', () => {
    const d = (n: string) => sounds[n]!.duration_ms
    for (const n of ['piano', 'piano_low', 'piano_high']) {
      expect(d(n), n).toBeGreaterThanOrEqual(5000)
      expect(d(n), n).toBeLessThanOrEqual(8000)
    }
    expect(d('bell')).toBeGreaterThanOrEqual(4000)
    expect(d('bell')).toBeLessThanOrEqual(7000)
  })

  it('is quiet: nothing peaks above -12 dBFS, and the pianos match', () => {
    for (const name of SLICES) expect(sounds[name]!.peak_dbfs, name).toBeLessThanOrEqual(-12)
    for (const n of ['piano_low', 'piano_high']) expect(Math.abs(sounds[n]!.lufs - sounds.piano!.lufs), n).toBeLessThanOrEqual(1)
    // the sky music's loudest note stays under the bell
    expect(sounds.piano_high!.peak_dbfs + db(GAIN_CEILING)).toBeLessThan(sounds.bell!.peak_dbfs - 6)
  })
})

describe('the circle\'s tones', () => {
  it('rise slowly from silence and end in silence, without an edge', () => {
    for (const [name, r] of Object.entries(TONES)) {
      const e = envelope(r)
      expect(e[0], name).toBe(0)
      expect(e[e.length - 1], name).toBe(0)
      expect(Math.max(...e), name).toBeLessThanOrEqual(1)
      // no step between neighbouring points bigger than a smooth rise allows
      let jump = 0
      for (let i = 1; i < e.length; i++) jump = Math.max(jump, Math.abs(e[i]! - e[i - 1]!))
      expect(jump, name).toBeLessThan(0.05)
      // 10% to 90% of the rise takes more than half the attack
      const t10 = (r.attack * 2 * Math.asin(Math.sqrt(0.1))) / Math.PI
      const t90 = (r.attack * 2 * Math.asin(Math.sqrt(0.9))) / Math.PI
      expect(envelopeAt(r, t10)).toBeCloseTo(0.1, 5)
      expect(envelopeAt(r, t90)).toBeCloseTo(0.9, 5)
      expect(t90 - t10, name).toBeGreaterThan(r.attack / 2)
    }
    expect(TONES.stone.attack).toBeGreaterThanOrEqual(0.06) // a slow attack: not a click
    expect(TONES.wake.attack).toBeGreaterThan(TONES.stone.attack)
  })

  it('are low, soft and short (stone), fuller and longer (wake), under a low-pass', () => {
    expect(TONES.stone.hz).toBeLessThan(200)
    expect(TONES.stone.duration).toBeLessThanOrEqual(1.5)
    expect(TONES.wake.duration).toBeGreaterThan(TONES.stone.duration * 3)
    expect(TONES.wake.partials.length).toBeGreaterThan(TONES.stone.partials.length)
    for (const r of Object.values(TONES)) {
      expect(r.lowpass).toBeLessThanOrEqual(1200)
      for (const p of r.partials) expect(p.db).toBeLessThanOrEqual(0)
      expect(r.partials.some((p) => p.spread > 0)).toBe(true) // detuned pairs: it beats, it breathes
    }
  })

  it('stay far under the bell: everything in phase at the top of the envelope is the most they can reach', () => {
    for (const [name, r] of Object.entries(TONES)) {
      const sum = r.partials.reduce((s, p, i) => s + partialAmps(r)[i]! * (p.spread ? 2 : 1), 0)
      expect(db(sum), name).toBeCloseTo(r.peak, 6)
    }
    expect(TONES.stone.peak).toBeLessThanOrEqual(sounds.bell!.peak_dbfs - 12)
    expect(TONES.wake.peak).toBeLessThanOrEqual(sounds.bell!.peak_dbfs - 6)
    expect(TONES.stone.peak).toBeLessThan(TONES.wake.peak)
    expect(STONE_MS).toBe(700)
  })
})

describe('fades', () => {
  it('fade in from silence as the square of time, and out along a cosine, both ending where they should', () => {
    const up = fadeCurve(0, 1, AMBIENT_FADE_IN)
    expect(up[0]).toBe(0)
    expect(up[up.length - 1]).toBeCloseTo(1, 6)
    // two seconds into the ten: under -25 dB
    expect(db(up[Math.round((up.length - 1) * 0.2)]!)).toBeLessThan(-25)
    for (let i = 1; i < up.length; i++) expect(up[i]!).toBeGreaterThanOrEqual(up[i - 1]!)
    const down = fadeCurve(0.7, 0, AMBIENT_FADE_OUT)
    expect(down[0]).toBeCloseTo(0.7, 6)
    expect(down[down.length - 1]).toBeCloseTo(0, 6)
    for (let i = 1; i < down.length; i++) expect(down[i]!).toBeLessThanOrEqual(down[i - 1]!)
    expect(AMBIENT_FADE_IN).toBe(10)
    expect(AMBIENT_FADE_OUT).toBe(3)
  })
})

describe('the sky gate', () => {
  function clock() {
    let t = 0
    let id = 0
    const q = new Map<number, { at: number; fn: () => void }>()
    return {
      setTimeout: (fn: () => void, ms: number) => (q.set(++id, { at: t + ms, fn }), id),
      clearTimeout: (i: unknown) => void q.delete(i as number),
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
    }
  }
  const setup = () => {
    const c = clock()
    const log: string[] = []
    const gate = createSkyGate({ start: () => log.push('start'), stop: () => log.push('stop'), setTimeout: c.setTimeout, clearTimeout: c.clearTimeout })
    return { c, log, gate }
  }

  it('measures how much of the window the sky fills', () => {
    expect(skyFill(0, 2000, 800)).toBe(1)
    expect(skyFill(-1500, 400, 800)).toBe(0.5)
    expect(skyFill(200, 3000, 800)).toBe(0.75)
    expect(skyFill(900, 3000, 800)).toBe(0)
    expect(skyFill(0, 100, 0)).toBe(0)
  })

  it('starts only after the sky has filled 85% of the window for eight seconds without a break', () => {
    expect(SKY_FILL).toBe(0.85)
    expect(SKY_DWELL_MS).toBe(8000)
    const { c, log, gate } = setup()
    gate.update(0.84, false)
    c.advance(20_000)
    expect(log).toEqual([])
    gate.update(0.9, false)
    c.advance(7_900)
    expect(log).toEqual([])
    gate.update(0.6, false) // a scroll away resets the wait
    c.advance(1_000)
    gate.update(0.95, false)
    gate.update(1, false) // more updates do not restart or double it
    c.advance(7_999)
    expect(log).toEqual([])
    c.advance(1)
    expect(log).toEqual(['start'])
    expect(gate.playing).toBe(true)
  })

  it('stops when the reader leaves the sky or hides the tab, and not on a small scroll', () => {
    const { c, log, gate } = setup()
    gate.update(1, false)
    c.advance(SKY_DWELL_MS)
    gate.update(SKY_LEAVE + 0.05, false) // still in the sky
    expect(log).toEqual(['start'])
    gate.update(SKY_LEAVE - 0.05, false)
    expect(log).toEqual(['start', 'stop'])
    gate.update(1, false)
    c.advance(SKY_DWELL_MS)
    gate.update(1, true)
    expect(log).toEqual(['start', 'stop', 'start', 'stop'])
    gate.update(1, true) // hidden: never starts
    c.advance(60_000)
    expect(log.length).toBe(4)
  })
})

describe('the circuit', () => {
  it('says one thing: wake, once, when it wakes; everything else it names is silent', () => {
    const played: string[] = []
    const voice = createCircuitVoice((n) => (played.push(n), true))
    expect(voice(['tick_1', 'piano:-3.00', 'clack'], false)).toEqual([])
    expect(voice(['tick_2'], true)).toEqual(['wake'])
    expect(voice(['piano:4.00', 'bell', 'tick_3'], true)).toEqual([])
    expect(voice([], false)).toEqual([])
    expect(voice([], true)).toEqual(['wake']) // after sleeping, it may wake again
    expect(played).toEqual(['wake', 'wake'])
  })
})

describe('pure parts', () => {
  it('reads a family from a name', () => {
    expect(familyOf('piano_low')).toBe('piano')
    expect(familyOf('piano_high')).toBe('piano')
    expect(familyOf('tick_2')).toBe('tick')
    expect(familyOf('bell')).toBe('bell')
  })

  it('cools a family down', () => {
    const g = createGate()
    expect(g.can('stone', 0, 700)).toBe(true)
    g.did('stone', 0)
    expect(g.can('stone', 699, 700)).toBe(false)
    expect(g.can('bell', 1, 700)).toBe(true)
    expect(g.can('stone', 700, 700)).toBe(true)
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
    expect(palette.piano_base.hz).toBe(220)
  })

  it('turns a palette into engine options, with the tones made in code', () => {
    const o = paletteOptions(palette as never, '/')
    expect(o.sprites).toEqual({ scene: '/sound/scene.mp3' })
    expect(o.eager).toEqual(['scene']) // fetched on the first click: the bell is ready soon after
    expect(Object.keys(o.sounds).sort()).toEqual([...SLICES, 'stone', 'wake'].sort())
    expect(o.sounds.stone?.tone).toBe(TONES.stone)
    expect(o.sounds.stone?.cooldownMs).toBe(STONE_MS)
    expect(o.sounds.wake?.tone).toBe(TONES.wake)
    expect(o.sounds.bell?.sprite).toBe('scene')
    expect(o.sounds.rocket).toBeUndefined()
    expect(o.sounds.piano?.voices).toBe(6)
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

  function setup(opts: { clockNull?: boolean; enabled?: boolean; seed?: number; firstIn?: number | null } = {}) {
    const c = clock()
    const notes: { rate: number; gain: number; when: number }[] = []
    let enabled = opts.enabled ?? true
    const prepare = vi.fn()
    const amb = createAmbient({
      note: (rate, gain, when) => (notes.push({ rate, gain, when }), true),
      now: () => (opts.clockNull ? null : c.now()),
      enabled: () => enabled,
      prepare,
      rnd: mulberry32(opts.seed ?? 5),
      firstIn: opts.firstIn === null ? undefined : (opts.firstIn ?? 1),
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

  it('waits three to six seconds for its first note, and plays its first phrases softer', () => {
    expect(FIRST_MIN).toBeGreaterThanOrEqual(3)
    expect(ENTRY.every((g, i) => g < 1 && (i === 0 || g > ENTRY[i - 1]!))).toBe(true)
    expect(entryGain(0)).toBe(ENTRY[0])
    expect(entryGain(ENTRY.length)).toBe(1)
    for (let seed = 1; seed <= 30; seed++) {
      const { c, notes, amb } = setup({ seed, firstIn: null })
      amb.start()
      c.advance(FIRST_MIN * 1000 - 200)
      expect(notes.length, `seed ${seed}`).toBe(0)
      c.advance((FIRST_MAX - FIRST_MIN) * 1000 + 400)
      expect(notes.length, `seed ${seed}`).toBeGreaterThan(0)
      expect(notes[0]!.gain, `seed ${seed}`).toBeLessThanOrEqual(GAIN_CEILING * ENTRY[0] + 1e-3)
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
    closest(sel: string) {
      return sel === '[data-sound-toggle]' ? button : null
    },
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

/** a click target that is not the mute switch: a link, a row, the figure */
const plain = { closest: () => null, matches: () => false, tagName: 'A' }

function fakeParam(value = 1) {
  return {
    value,
    calls: [] as string[],
    cancelScheduledValues() {},
    cancelAndHoldAtTime() {},
    setTargetAtTime() {},
    setValueAtTime(v: number) {
      this.calls.push(`set ${v}`)
    },
    setValueCurveAtTime(c: Float32Array, _t: number, d: number) {
      this.calls.push(`curve ${c[0]!.toFixed(2)}->${c[c.length - 1]!.toFixed(2)} in ${d}s`)
    },
  }
}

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
  class FakeOsc {
    type = 'sine'
    frequency = fakeParam(440)
    detune = fakeParam(0)
    onended: (() => void) | null = null
    started: number | undefined
    connect() {}
    disconnect() {}
    start(t: number) {
      this.started = t
    }
    stop() {}
  }
  class FakeContext {
    state = 'running'
    currentTime = 5
    destination = {}
    sources: FakeSource[] = []
    oscillators: FakeOsc[] = []
    gains: ReturnType<typeof fakeParam>[] = []
    constructor() {
      created.push(this)
    }
    createGain() {
      const gain = fakeParam(1)
      this.gains.push(gain)
      return { gain, connect() {}, disconnect() {} }
    }
    createBiquadFilter() {
      return { type: '', frequency: fakeParam(350), Q: fakeParam(1), connect() {}, disconnect() {} }
    }
    createOscillator() {
      const o = new FakeOsc()
      this.oscillators.push(o)
      return o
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
      this.state = 'running'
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

function engineWith(win: Record<string, unknown>, extra: Partial<EngineOptions> = {}) {
  const base = paletteOptions(palette as never, '/')
  return createEngine({ ...base, window: win as unknown as Window, ...extra })
}

afterEach(() => vi.unstubAllGlobals())

describe('without Web Audio', () => {
  it('does nothing and does not throw when there is no window', () => {
    const e = createEngine({ ...paletteOptions(palette as never), window: undefined })
    expect(() => {
      const unbind = e.bind()
      unbind()
      e.setEnabled(false)
      e.setEnabled(true)
      e.fade('sky', 1, 10)
      e.dispose()
    }).not.toThrow()
    expect(e.play('bell')).toBe(false)
    expect(e.play('stone')).toBe(false)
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
      doc.fire('pointerdown', { target: plain })
      doc.fire('visibilitychange')
    }).not.toThrow()
    expect(e.play('bell')).toBe(false)
    expect(e.play('piano', { when: 2, rate: 1.5, gain: 0.5 })).toBe(false)
    expect(e.now()).toBeNull()
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(doc.button.hidden).toBe(true) // the switch hides itself
    expect(() => e.dispose()).not.toThrow()
  })

  it('survives storage that throws', () => {
    const doc = fakeDocument()
    const win = {
      document: doc,
      get localStorage(): Storage {
        throw new Error('blocked')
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

  it('shows the state on the switch, and the switch itself makes no sound', async () => {
    const { FakeContext, created } = fakeAudio()
    const doc = fakeDocument()
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) })))
    const e = engineWith({ document: doc, localStorage: fakeStorage(), AudioContext: FakeContext, performance })
    e.bind(doc as unknown as Document)
    expect(doc.button.hidden).toBe(false)
    expect(doc.button.textContent).toBe('sound on')
    expect(doc.button.getAttribute('aria-pressed')).toBe('true')
    doc.fire('click', { target: doc.button }) // off
    expect(doc.button.textContent).toBe('sound off')
    expect(doc.button.getAttribute('aria-pressed')).toBe('false')
    doc.fire('click', { target: doc.button }) // on again
    await flush()
    expect(e.isEnabled()).toBe(true)
    const c = created[0]!
    expect(c.sources.length + c.oscillators.length).toBe(0)
  })
})

describe('with a fake AudioContext', () => {
  function setup(opts: { clock?: () => number } = {}) {
    const { FakeContext, created } = fakeAudio()
    const doc = fakeDocument()
    const fetchSpy = vi.fn(async (url: string) => ({ ok: url.length > 0, arrayBuffer: async () => new ArrayBuffer(8) }))
    vi.stubGlobal('fetch', fetchSpy)
    const perf = opts.clock ? { now: opts.clock } : performance
    const e = engineWith({ document: doc, localStorage: fakeStorage(), AudioContext: FakeContext, performance: perf })
    e.bind(doc as unknown as Document)
    return { e, doc, created, fetchSpy }
  }

  it('creates and fetches nothing before the first click, and scene.mp3 right after it', async () => {
    const { e, doc, created, fetchSpy } = setup()
    expect(e.play('bell')).toBe(false)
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
    expect(fetchSpy.mock.calls.map((c) => c[0])).toEqual(['/sound/scene.mp3'])
    expect(e.now()).toBe(5)
  })

  it('makes no sound when links, rows or buttons are clicked or hovered', async () => {
    const { doc, created } = setup()
    doc.fire('click', { target: plain })
    await flush()
    for (const type of ['pointerenter', 'pointerover', 'click', 'change']) doc.fire(type, { target: plain, pointerType: 'mouse' })
    await flush()
    expect(created[0]!.sources.length + created[0]!.oscillators.length).toBe(0)
  })

  it('rings the bell struck by the very click that wakes the audio (press, bell, click, fetch, decode)', async () => {
    const { e, doc, created, fetchSpy } = setup()
    doc.fire('pointerdown', { target: plain }) // the press on the cathedral
    expect(e.play('bell')).toBe(false) // the scene asks on the next frame: no context yet, remembered
    doc.fire('click', { target: plain }) // the same gesture's click unlocks
    await flush()
    expect(fetchSpy.mock.calls.map((c) => c[0])).toEqual(['/sound/scene.mp3'])
    const c = created[0]!
    expect(c.sources.length).toBe(1)
    const [offset, duration] = palette.sprites.scene.map.bell
    expect(c.sources[0]!.started).toEqual([5, offset! / 1000, duration! / 1000])
  })

  it('rings the first bell when the sprite takes longer than the ordinary pending window', async () => {
    let t = 0
    const { e, doc, created } = setup({ clock: () => t })
    doc.fire('click', { target: plain })
    expect(e.play('bell')).toBe(false) // decoding
    t = PENDING_MS + 1
    await flush()
    expect(created[0]!.sources.length).toBe(1)
    expect(e.play('bell')).toBe(false) // one bell at a time, and its cooldown
  })

  it('does not save up a sound for the first click that no press asked for (a scroll, the clock)', async () => {
    let t = 0
    const { e, doc, created } = setup({ clock: () => t })
    expect(e.play('stone')).toBe(false) // no press
    t = 200
    doc.fire('click', { target: plain })
    await flush()
    expect(created[0]!.sources.length).toBe(0)
    // and a press long ago does not count either
    doc.fire('pointerdown', { target: plain })
    t += PRESS_MS + PENDING_MS
    expect(e.play('stone')).toBe(true) // the context is there: plays at once
  })

  it('forgets a remembered strike that could not play within BELL_PENDING_MS', async () => {
    let t = 0
    const { e, doc, created } = setup({ clock: () => t })
    doc.fire('pointerdown', { target: plain })
    e.play('bell')
    t = BELL_PENDING_MS + 1
    doc.fire('click', { target: plain })
    await flush()
    expect(created[0]!.sources.length).toBe(0)
  })

  it.each(['mute', 'hidden tab', 'cathedral leaves and returns'])('drops a pending bell after %s', async (reason) => {
    const { e, doc, created } = setup()
    let visible = true
    let cancel: (() => void) | undefined
    const stop = vi.fn()
    doc.fire('click', { target: plain })
    expect(e.play('bell', {
      valid: () => visible,
      watch: (onCancel) => {
        cancel = onCancel
        return stop
      },
    })).toBe(false)
    if (reason === 'mute') {
      e.setEnabled(false)
      e.setEnabled(true)
    } else if (reason === 'hidden tab') {
      doc.hidden = true
      doc.fire('visibilitychange')
      doc.hidden = false
      doc.fire('visibilitychange')
    } else {
      visible = false
      cancel?.()
      visible = true
    }
    expect(stop).toHaveBeenCalledOnce()
    await flush()
    expect(created[0]!.sources.length).toBe(0)
  })

  it('stops watching when a pending strike plays or expires while loading', async () => {
    vi.useFakeTimers()
    try {
      const { e, doc, created } = setup()
      const stop = vi.fn()
      doc.fire('pointerdown', { target: plain })
      e.play('bell', { watch: () => stop })
      doc.fire('click', { target: plain })
      await flush()
      expect(created[0]!.sources).toHaveLength(1)
      expect(stop).toHaveBeenCalledOnce()

      const stillLoading = setup()
      stillLoading.fetchSpy.mockImplementation(() => new Promise(() => {}))
      stillLoading.doc.fire('click', { target: plain })
      stillLoading.e.play('bell', { watch: () => stop })
      await vi.advanceTimersByTimeAsync(BELL_PENDING_MS)
      expect(stop).toHaveBeenCalledTimes(2)
      expect(stillLoading.created[0]!.sources).toHaveLength(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('lets the ring sound at most once every 700 ms, however fast it is turned', async () => {
    let t = 0
    const { e, doc, created } = setup({ clock: () => t })
    doc.fire('click', { target: plain })
    await flush()
    const c = created[0]!
    let played = 0
    const ringing: { until: number; osc: { onended: (() => void) | null } }[] = []
    for (t = 0; t < 3000; t += 16) {
      // a stone dies away after its duration: give its voice back
      for (const r of ringing.splice(0).filter((r) => (r.until > t ? (ringing.push(r), false) : true))) r.osc.onended?.()
      if (e.play('stone')) {
        played++
        ringing.push({ until: t + TONES.stone.duration * 1000, osc: c.oscillators.at(-1)! })
      }
    }
    expect(played).toBe(5) // at 0, 704, 1408, 2112, 2816
    expect(e.play('stone', { when: 9 })).toBe(false) // scheduling does not get round it
    t += STONE_MS
    for (const r of ringing.splice(0)) if (r.until <= t) r.osc.onended?.()
    expect(e.play('stone')).toBe(true)
    // a stone is two to eight sines, a low-pass, an envelope from 0 along a curve: no buffer
    expect(c.sources.length).toBe(0)
    expect(c.oscillators.length).toBe(played * 7 + 7)
    expect(c.gains.some((g) => g.calls.includes('set 0') && g.calls.some((x) => x.startsWith('curve 0.00->0.00')))).toBe(true)
  })

  it('plays wake as one long tone', async () => {
    const { e, doc, created } = setup()
    doc.fire('click', { target: plain })
    await flush()
    expect(e.play('wake')).toBe(true)
    expect(e.play('wake')).toBe(false)
    const c = created[0]!
    expect(c.oscillators.length).toBe(TONES.wake.partials.reduce((s, p) => s + (p.spread ? 2 : 1), 0))
  })

  it('schedules on the context clock and limits voices per family', async () => {
    const { e, doc, created } = setup()
    doc.fire('click', { target: plain })
    await flush()
    const c = created[0]!
    expect(e.play('piano', { when: 7.5 })).toBe(true)
    expect(c.sources[0]!.started?.[0]).toBe(7.5)
    expect(e.play('piano_low', { when: 1 })).toBe(true) // in the past: now; a variant shares the family
    expect(c.sources[1]!.started?.[0]).toBe(5)
    for (let i = 0; i < 4; i++) expect(e.play('piano_high', { when: 8 })).toBe(true)
    expect(e.play('piano', { when: 8 })).toBe(false) // six voices for the family
    c.sources[0]!.onended?.()
    expect(e.play('piano', { when: 8.1 })).toBe(true)
    expect(e.play('bell', { when: 8 })).toBe(true) // another family has voices of its own
  })

  it('fades a channel from silence, and remembers a fade asked for before the first click', async () => {
    const { e, doc, created } = setup()
    e.fade('sky', 1, AMBIENT_FADE_IN) // the reader is in the sky before any click
    doc.fire('click', { target: plain })
    await flush()
    const c = created[0]!
    expect(e.play('piano', { when: 6, gain: 0.3, channel: 'sky' })).toBe(true)
    const channel = c.gains.find((g) => g.calls.some((x) => x === `curve 0.00->1.00 in ${AMBIENT_FADE_IN}s`))
    expect(channel).toBeDefined()
    channel!.value = 0.6 // where the ramp has got to
    e.fade('sky', 0, AMBIENT_FADE_OUT)
    expect(channel!.calls.at(-1)).toBe(`curve 0.60->0.00 in ${AMBIENT_FADE_OUT}s`)
  })

  it('plays nothing when muted or when the tab is hidden', async () => {
    const { e, doc } = setup()
    doc.fire('click', { target: plain })
    await flush()
    doc.hidden = true
    expect(e.play('piano', { when: 6 })).toBe(false)
    doc.hidden = false
    e.setEnabled(false)
    expect(e.play('piano', { when: 6 })).toBe(false)
    e.setEnabled(true)
    expect(e.play('piano', { when: 6 })).toBe(true)
  })
})
