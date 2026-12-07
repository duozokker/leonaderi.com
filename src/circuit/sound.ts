/**
 * Plays the circuit's sound names through the site's sound module. `piano:<semitones>` is a note of the piano
 * re-pitched by that many semitones; the second note of a tick is rolled 60 ms after the first, like a hand on old
 * keys. Names the sound module does not know are skipped, so the circuit is silent rather than broken.
 */
import { now, play, semitones, SOUND_NAMES, type SoundName } from '../sound/index.ts'

export type CircuitSound = { readonly name: string; readonly semitones: number }

/** `piano:-11.94` -> { name: 'piano', semitones: -11.94 }; a plain name has 0 semitones. */
export function parseSound(text: string): CircuitSound {
  const i = text.indexOf(':')
  if (i < 0) return { name: text, semitones: 0 }
  const n = Number(text.slice(i + 1))
  return { name: text.slice(0, i), semitones: Number.isFinite(n) ? n : 0 }
}

const known = (name: string): name is SoundName => (SOUND_NAMES as readonly string[]).includes(name)

export function playCircuitSounds(names: readonly string[]): void {
  let notes = 0
  for (const text of names) {
    const s = parseSound(text)
    if (!known(s.name)) continue
    if (s.name !== 'piano') {
      play(s.name)
      continue
    }
    const t = now()
    const when = notes > 0 && t !== null ? t + 0.06 * notes : undefined
    play(s.name, { rate: semitones(s.semitones), when })
    notes++
  }
}
