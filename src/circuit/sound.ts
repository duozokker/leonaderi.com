/**
 * What the hidden circuit is allowed to say: one thing. When it wakes, one full, slow tone (`wake`, made in code,
 * see src/sound/tones.ts). Everything else the layer names (the tick of each wire, the clack of a cut, the piano
 * note of every ignition, the bell of the held centre) stays silent: the circuit is felt, not heard.
 *
 * Call it every frame with what the layer's step returned and whether it is awake:
 *   playCircuitSounds(layer.step(env, nodes), layer.awake)
 * The tone plays on the frame the circuit goes from asleep to awake, once; it may play again only after the
 * circuit has slept.
 */
import { play } from '../sound/index.ts'

export type CircuitSound = { readonly name: string; readonly semitones: number }

/** `piano:-11.94` -> { name: 'piano', semitones: -11.94 }; a plain name has 0 semitones. */
export function parseSound(text: string): CircuitSound {
  const i = text.indexOf(':')
  if (i < 0) return { name: text, semitones: 0 }
  const n = Number(text.slice(i + 1))
  return { name: text.slice(0, i), semitones: Number.isFinite(n) ? n : 0 }
}

/** the sounds a frame of the circuit plays: `wake` on the frame it wakes, nothing else, ever */
export function createCircuitVoice(out: (name: 'wake') => boolean = (name) => play(name)) {
  let awake = false
  return (_names: readonly string[], nowAwake = false, silent = false): string[] => {
    const woke = nowAwake && !awake
    awake = nowAwake
    if (!woke || silent) return []
    out('wake')
    return ['wake']
  }
}

const voice = createCircuitVoice()

/** play what one frame of the circuit may play (see the header); returns the names played */
export function playCircuitSounds(names: readonly string[], awake = false, silent = false): string[] {
  return voice(names, awake, silent)
}
