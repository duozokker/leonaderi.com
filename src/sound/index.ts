/**
 * The sound layer of the site: very little, very quiet. Reading the page is silent: nothing sounds on hover, on a
 * link, on a button or on scrolling past a city. What remains:
 *
 *   stone    the great circle's ring settles into a new position when the reader turns it (at most every 700 ms);
 *            synthesised (tones.ts). The ring's old names tick_1..3 and clack are accepted and play it.
 *   wake     the hidden circuit wakes (circuit/sound.ts); synthesised, fuller and longer
 *   bell     the cathedral's bell: one far stroke (scene.mp3)
 *   rocket   the sky scene's soft rise (scene.mp3), under the bell
 *   piano    the sky music only (ambient.ts): never played by anything else
 *
 * Nothing is created or fetched before the visitor's first click; after it, scene.mp3 is fetched once.
 *
 *   initSound()            reflect the [data-sound-toggle] switch and let it be clicked (silently)
 *   play(name, opts)       a sound; `rate` re-pitches a sample, `when` schedules on the AudioContext clock
 *   now()                  the AudioContext clock in seconds, or null (no click yet, no Web Audio)
 *   isEnabled()            the visitor's preference (default on, remembered in localStorage)
 *   startAmbient()         the sky music: fades in from silence over AMBIENT_FADE_IN s; idempotent
 *   stopAmbient()          no new notes, and what rings fades out over AMBIENT_FADE_OUT s; idempotent
 *
 * `piano` is three samples of one instrument (C3, A3, C5); play('piano', { rate }) picks the nearest one, so a
 * note is never moved by more than about nine semitones. Levels are baked into the files: gain 1 is the design.
 */
// named imports: the bundler drops `sounds` (provenance: how each sound was made, measurements) from the page
import { gains, limits, master, piano_samples, sprites } from './palette.json'
import { createAmbient } from './ambient.ts'
import { createEngine, familyOf, type Engine, type PlayOptions, type SoundDef } from './engine.ts'
import { AMBIENT_FADE_IN, AMBIENT_FADE_OUT } from './sky-gate.ts'
import { STONE_MS, TONES } from './tones.ts'

export const SOUND_NAMES = ['stone', 'wake', 'bell', 'rocket', 'piano'] as const

export type SoundName = (typeof SOUND_NAMES)[number]
export type SoundOptions = Pick<PlayOptions, 'rate' | 'gain' | 'when'>

/** names the great circle's ring still sends (src/figure/now.ts): each is the ring settling, so it plays `stone` */
export const RING_NAMES: Readonly<Record<string, SoundName>> = { tick_1: 'stone', tick_2: 'stone', tick_3: 'stone', clack: 'stone' }

/** the channel the sky music plays into, so it can fade */
export const SKY_CHANNEL = 'sky'

export interface Palette {
  master: number
  sprites: Record<string, { file: string; map: Record<string, number[]> }>
  gains: Record<string, number>
  limits: Record<string, { voices: number; cooldown_ms: number }>
}

/** the tones made in code, their voices and cooldowns */
const TONE_DEFS: Record<string, SoundDef> = {
  stone: { tone: TONES.stone, gain: 1, voices: 2, cooldownMs: STONE_MS },
  wake: { tone: TONES.wake, gain: 1, voices: 1, cooldownMs: 8000 },
}

/** the engine options a palette describes (exported for tests) */
export function paletteOptions(p: Palette, base = '/') {
  const sounds: Record<string, SoundDef> = { ...TONE_DEFS }
  for (const sprite of Object.keys(p.sprites)) {
    const map = p.sprites[sprite]?.map ?? {}
    for (const name of Object.keys(map)) {
      const slice = map[name]
      if (!slice) continue
      const limit = p.limits[familyOf(name)]
      sounds[name] = { sprite, slice, gain: p.gains[name] ?? 0, voices: limit?.voices ?? 1, cooldownMs: limit?.cooldown_ms ?? 0 }
    }
  }
  const urls: Record<string, string> = {}
  for (const id of Object.keys(p.sprites)) urls[id] = `${base}sound/${p.sprites[id]?.file}`
  // scene.mp3 holds the bell: fetched on the first click, so a bell struck soon after is heard at once
  return { sprites: urls, sounds, eager: Object.keys(p.sprites), master: p.master }
}

/** the piano sample nearest to a playbackRate (relative to A3) and the rate that sample needs */
export function pianoSample(rate = 1, samples: Record<string, { midi: number }> = piano_samples): { name: string; rate: number } {
  const r = rate > 0 && Number.isFinite(rate) ? rate : 1
  const target = 57 + 12 * Math.log2(r)
  let best = 'piano'
  let dist = Infinity
  for (const [name, s] of Object.entries(samples)) {
    const d = Math.abs(target - s.midi)
    if (d < dist) {
      dist = d
      best = name
    }
  }
  return { name: best, rate: semitones(target - (samples[best]?.midi ?? 57)) }
}

let engine: Engine | undefined
let unbind: (() => void) | undefined

function get(): Engine {
  return (engine ??= createEngine(paletteOptions({ master, sprites, gains, limits } as unknown as Palette, '/')))
}

/** reflect the mute switch; safe to call twice. Returns a function that unwires it. */
export function initSound(): () => void {
  try {
    if (typeof document === 'undefined') return () => {}
    unbind?.()
    unbind = get().bind(document)
  } catch {
    /* the site is silent, not broken */
  }
  return () => {
    unbind?.()
    unbind = undefined
  }
}

/** the sound a name plays: a SoundName, or one of the ring's old names; anything else is silent */
export function resolveName(name: string): SoundName | undefined {
  if ((SOUND_NAMES as readonly string[]).includes(name)) return name as SoundName
  return RING_NAMES[name]
}

function playOn(name: string, opts: PlayOptions | undefined): boolean {
  const n = resolveName(name)
  if (!n) return false
  if (n === 'piano') {
    const s = pianoSample(opts?.rate)
    return get().play(s.name, { ...opts, rate: s.rate })
  }
  return get().play(n, opts)
}

/** play a sound. Returns whether it started (false: muted, not ready, hidden tab, voice limit, cooldown). */
export function play(name: SoundName | keyof typeof RING_NAMES, opts?: SoundOptions): boolean {
  try {
    return playOn(name, opts)
  } catch {
    return false
  }
}

export function now(): number | null {
  try {
    return get().now()
  } catch {
    return null
  }
}

export function isEnabled(): boolean {
  try {
    return get().isEnabled()
  } catch {
    return false
  }
}

export function setEnabled(on: boolean): void {
  try {
    get().setEnabled(on)
  } catch {
    /* silent */
  }
}

let ambient: ReturnType<typeof createAmbient> | undefined

/** the sky music; call when the reader is in the sky (see sky-gate.ts). Plays only with sound on and after a click. */
export function startAmbient(): void {
  try {
    ambient ??= createAmbient({
      note: (rate, gain, when) => playOn('piano', { rate, gain, when, channel: SKY_CHANNEL }),
      now,
      enabled: isEnabled,
      prepare: () => get().prepare('piano'),
    })
    get().fade(SKY_CHANNEL, 1, AMBIENT_FADE_IN)
    ambient.start()
  } catch {
    /* silent */
  }
}

/** stop the sky music: no new notes, and the ringing ones fade out */
export function stopAmbient(): void {
  try {
    if (!ambient?.isRunning()) return
    ambient.stop()
    get().fade(SKY_CHANNEL, 0, AMBIENT_FADE_OUT)
  } catch {
    /* silent */
  }
}

/** playbackRate for n semitones */
export function semitones(n: number): number {
  return 2 ** (n / 12)
}
