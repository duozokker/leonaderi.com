/**
 * The sound layer of the site: tiny, optional, quiet. Nothing is created or fetched before the visitor's first
 * click; after it, ui.wav (ticks, clack, select, toggle) is fetched once, and scene.mp3 (piano, bell, rocket, train)
 * only when one of its sounds is first asked for.
 *
 *   initSound()            wire data-sound="hover|select|toggle" and the [data-sound-toggle] button
 *   play(name, opts)       a sound; `rate` re-pitches it, `when` schedules on the AudioContext clock
 *   now()                  the AudioContext clock in seconds, or null (no click yet, no Web Audio)
 *   isEnabled()            the visitor's preference (default on, remembered in localStorage)
 *   pentatonic(step)       a playbackRate for the piano: step 0 is its own A3, 0..4 A B C# E F#, 5.. the next octave
 *   startAmbient()         the sky music: piano fragments and long silences (see ambient.ts); idempotent
 *   stopAmbient()          no new notes; the ringing ones decay. Idempotent
 *
 * `piano` is three samples of one instrument (C3, A3, C5); play('piano', { rate }) picks the nearest one, so a
 * note is never moved by more than about nine semitones. Levels are baked into the files: gain 1 is the design.
 */
// named imports: the bundler drops `sounds` (provenance: how each sound was made, measurements) from the page
import { gains, limits, master, piano_samples, sprites } from './palette.json';
import { createAmbient } from './ambient.ts';
import { createUiSound, familyOf, type PlayOptions, type SoundDef, type UiSound } from './ui-sound.ts';

export const SOUND_NAMES = [
  'tick_1',
  'tick_2',
  'tick_3',
  'clack',
  'select',
  'toggle',
  'piano',
  'bell',
  'rocket',
  'train',
] as const;

export type SoundName = (typeof SOUND_NAMES)[number];
export type SoundOptions = Pick<PlayOptions, 'rate' | 'gain' | 'when'>;

export interface Palette {
  master: number;
  sprites: Record<string, { file: string; map: Record<string, number[]> }>;
  gains: Record<string, number>;
  limits: Record<string, { voices: number; cooldown_ms: number }>;
}

/** the engine options a palette describes (exported for tests) */
export function paletteOptions(p: Palette, base = '/') {
  const sounds: Record<string, SoundDef> = {};
  for (const sprite of Object.keys(p.sprites)) {
    const map = p.sprites[sprite]?.map ?? {};
    for (const name of Object.keys(map)) {
      const slice = map[name];
      if (!slice) continue;
      const limit = p.limits[familyOf(name)];
      sounds[name] = { sprite, slice, gain: p.gains[name] ?? 0, voices: limit?.voices ?? 1, cooldownMs: limit?.cooldown_ms ?? 0 };
    }
  }
  const urls: Record<string, string> = {};
  for (const id of Object.keys(p.sprites)) urls[id] = `${base}sound/${p.sprites[id]?.file}`;
  return { sprites: urls, sounds, eager: ['ui'], master: p.master };
}

/** the piano sample nearest to a playbackRate (relative to A3) and the rate that sample needs */
export function pianoSample(rate = 1, samples: Record<string, { midi: number }> = piano_samples): { name: string; rate: number } {
  const r = rate > 0 && Number.isFinite(rate) ? rate : 1;
  const target = 57 + 12 * Math.log2(r);
  let best = 'piano';
  let dist = Infinity;
  for (const [name, s] of Object.entries(samples)) {
    const d = Math.abs(target - s.midi);
    if (d < dist) {
      dist = d;
      best = name;
    }
  }
  return { name: best, rate: semitones(target - (samples[best]?.midi ?? 57)) };
}

let engine: UiSound | undefined;
let unbind: (() => void) | undefined;

function get(): UiSound {
  return (engine ??= createUiSound(paletteOptions({ master, sprites, gains, limits } as unknown as Palette, '/')));
}

/** wire the page's data attributes; safe to call twice. Returns a function that unwires it. */
export function initSound(): () => void {
  try {
    if (typeof document === 'undefined') return () => {};
    unbind?.();
    unbind = get().bind(document);
  } catch {
    /* the site is silent, not broken */
  }
  return () => {
    unbind?.();
    unbind = undefined;
  };
}

/** play a sound. Returns whether it started (false: muted, not ready, hidden tab, voice limit, cooldown). */
export function play(name: SoundName, opts?: SoundOptions): boolean {
  try {
    if (name === 'piano') {
      const s = pianoSample(opts?.rate);
      return get().play(s.name, { ...opts, rate: s.rate });
    }
    return get().play(name, opts);
  } catch {
    return false;
  }
}

export function now(): number | null {
  try {
    return get().now();
  } catch {
    return null;
  }
}

export function isEnabled(): boolean {
  try {
    return get().isEnabled();
  } catch {
    return false;
  }
}

export function setEnabled(on: boolean): void {
  try {
    get().setEnabled(on);
  } catch {
    /* silent */
  }
}

let ambient: ReturnType<typeof createAmbient> | undefined;

/** the sky music; call when the sky has been in view a few seconds. Plays only with sound on and after a click. */
export function startAmbient(): void {
  try {
    ambient ??= createAmbient({
      note: (rate, gain, when) => play('piano', { rate, gain, when }),
      now,
      enabled: isEnabled,
      prepare: () => get().prepare('piano'),
    });
    ambient.start();
  } catch {
    /* silent */
  }
}

/** stop the sky music: no new notes; the ones ringing decay on their own */
export function stopAmbient(): void {
  try {
    ambient?.stop();
  } catch {
    /* silent */
  }
}

/** playbackRate for n semitones */
export function semitones(n: number): number {
  return 2 ** (n / 12);
}

const PENTATONIC = [0, 2, 4, 7, 9]; // major pentatonic from the piano's A3: A B C# E F# (inside the sky music's F# Dorian)

/** playbackRate for a step of the pentatonic scale above (or below, when negative) the piano's own A3 */
export function pentatonic(step: number): number {
  const s = Math.round(step);
  const octave = Math.floor(s / 5);
  const degree = ((s % 5) + 5) % 5;
  return semitones(octave * 12 + (PENTATONIC[degree] ?? 0));
}
