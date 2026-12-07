/**
 * Tones made in code, for the great circle: no file, a few sine partials, a slow attack, a low-pass. Closer to a
 * stone settling or a small singing bowl than to a click.
 *
 *   stone   the ring settles into a new position (at most once every STONE_MS, however fast it is turned)
 *   wake    the hidden circuit wakes: the same material, fuller and longer
 *
 * Both sit in the key of the sky music (F# Dorian): stone on C#3, wake on an open fifth F#2 + C#3. The partial at
 * x2.76 is the bowl's inharmonic second mode; every partial is a pair of sines a few cents apart, so the tone beats
 * slowly, which is what makes it breathe. Levels: `peak` is the most the tone can reach (all partials in phase at
 * the top of the envelope); the real peak is lower. Both stay far under the bell (-17 dBFS peak).
 *
 * Pure parts (tested): envelope, fadeCurve, partialAmps. playTone builds the Web Audio graph (also in an
 * OfflineAudioContext, which is how the levels were measured).
 */

export interface TonePartial {
  /** frequency as a multiple of the tone's hz */
  ratio: number
  /** level in dB relative to the loudest partial */
  db: number
  /** the pair of sines sits this many cents either side; 0 is one sine */
  spread: number
}

export interface ToneRecipe {
  /** fundamental, Hz */
  hz: number
  partials: readonly TonePartial[]
  /** seconds to reach full level (a raised-cosine rise: no edge) */
  attack: number
  /** seconds: exponential decay time constant after the attack */
  tau: number
  /** seconds from start to silence */
  duration: number
  /** seconds: the last stretch fades to exactly zero */
  release: number
  /** low-pass cutoff, Hz (12 dB/octave, Q 0.5: no resonance) */
  lowpass: number
  /** dBFS the tone can reach at most, before the master level */
  peak: number
  /** each play is detuned at random by up to this many cents, so no two are the same */
  jitter: number
}

/** minimum ms between two stone tones */
export const STONE_MS = 700

export const TONES = {
  stone: {
    hz: 138.59, // C#3
    partials: [
      { ratio: 1, db: 0, spread: 3 },
      { ratio: 2, db: -10, spread: 2 }, // laptop speakers lose 138 Hz: the octave and the bowl mode carry it
      { ratio: 2.76, db: -13, spread: 4 },
      { ratio: 5.4, db: -30, spread: 0 },
    ],
    attack: 0.12,
    tau: 0.3,
    duration: 1.2,
    release: 0.3,
    lowpass: 900,
    peak: -31,
    jitter: 12,
  },
  wake: {
    hz: 92.5, // F#2
    partials: [
      { ratio: 1, db: 0, spread: 3 },
      { ratio: 1.5, db: -3, spread: 4 }, // C#3
      { ratio: 2, db: -9, spread: 2 }, // F#3
      { ratio: 2.76, db: -17, spread: 4 },
      { ratio: 3, db: -18, spread: 3 }, // C#4
      { ratio: 4.14, db: -28, spread: 0 }, // the bowl's mode over C#3
    ],
    attack: 0.8,
    tau: 1.5,
    duration: 5.2,
    release: 1.4,
    lowpass: 1100,
    peak: -25,
    jitter: 0,
  },
} as const satisfies Record<string, ToneRecipe>

export type ToneName = keyof typeof TONES

export const isTone = (name: string): name is ToneName => Object.prototype.hasOwnProperty.call(TONES, name)

const dbToGain = (db: number): number => 10 ** (db / 20)

/** the envelope at time t (seconds): 0 at the start and the end, 1 at the top of the attack */
export function envelopeAt(r: Pick<ToneRecipe, 'attack' | 'tau' | 'duration' | 'release'>, t: number): number {
  if (!(t > 0) || t >= r.duration) return 0
  let v = t < r.attack ? Math.sin((Math.PI / 2) * (t / r.attack)) ** 2 : Math.exp(-(t - r.attack) / r.tau)
  const end = r.duration - r.release
  if (t > end) v *= Math.cos((Math.PI / 2) * ((t - end) / r.release)) ** 2
  return v
}

/** the envelope sampled for setValueCurveAtTime: `rate` points a second, the first and last exactly 0 */
export function envelope(r: Pick<ToneRecipe, 'attack' | 'tau' | 'duration' | 'release'>, rate = 400): Float32Array {
  const n = Math.max(2, Math.round(r.duration * rate) + 1)
  const out = new Float32Array(n)
  for (let i = 0; i < n; i++) out[i] = envelopeAt(r, (i / (n - 1)) * r.duration)
  return out
}

/** linear amplitude of each sine (pairs counted twice), scaled so that all of them in phase reach `peak` */
export function partialAmps(r: Pick<ToneRecipe, 'partials' | 'peak'>): number[] {
  const each = r.partials.map((p) => dbToGain(p.db))
  const total = r.partials.reduce((s, p, i) => s + (each[i] ?? 0) * (p.spread ? 2 : 1), 0)
  const peak = dbToGain(r.peak)
  return each.map((a) => (a / total) * peak)
}

/**
 * A gain ramp from `from` to `to` over `seconds`: a fade in rises as the square of time (so it starts from
 * almost nothing and the first seconds are nearly silent); a fade out is a cosine, smooth at both ends.
 */
export function fadeCurve(from: number, to: number, seconds: number, rate = 50): Float32Array {
  const n = Math.max(2, Math.round(seconds * rate) + 1)
  const out = new Float32Array(n)
  const rising = to > from
  for (let i = 0; i < n; i++) {
    const x = i / (n - 1)
    const s = rising ? x * x : Math.sin((Math.PI / 2) * x) ** 2
    out[i] = from + (to - from) * s
  }
  return out
}

/** move an AudioParam from where it is now to `to` over `seconds` along fadeCurve; never a jump */
export function fadeParam(param: AudioParam, at: number, to: number, seconds: number): void {
  const p = param as AudioParam & { cancelAndHoldAtTime?: (t: number) => AudioParam }
  const from = Math.max(0, param.value)
  if (p.cancelAndHoldAtTime) p.cancelAndHoldAtTime(at)
  else param.cancelScheduledValues(at)
  if (seconds <= 0 || Math.abs(from - to) < 1e-4) {
    param.setValueAtTime(to, at)
    return
  }
  param.setValueAtTime(from, at)
  param.setValueCurveAtTime(fadeCurve(from, to, seconds), at, seconds)
}

/**
 * Build and start a tone at `when` on `ctx`, into `out`. `gain` scales it (default 1), `cents` detunes the whole
 * tone (default: random within the recipe's jitter), `onEnded` is called when it has died away. Returns the seconds it
 * lasts. Everything disconnects itself.
 */
export function playTone(
  ctx: BaseAudioContext,
  out: AudioNode,
  r: ToneRecipe,
  when: number,
  opts: { gain?: number; cents?: number; rnd?: () => number; onEnded?: () => void } = {},
): number {
  const rnd = opts.rnd ?? Math.random
  const cents = opts.cents ?? (rnd() * 2 - 1) * r.jitter
  const t0 = Math.max(when, ctx.currentTime)
  const env = ctx.createGain()
  env.gain.setValueAtTime(0, t0)
  env.gain.setValueCurveAtTime(envelope(r), t0, r.duration)
  const lp = ctx.createBiquadFilter()
  lp.type = 'lowpass'
  lp.frequency.value = r.lowpass
  lp.Q.value = 0.5
  const level = ctx.createGain()
  level.gain.value = opts.gain === undefined || !(opts.gain >= 0) ? 1 : opts.gain
  env.connect(lp)
  lp.connect(level)
  level.connect(out)
  const amps = partialAmps(r)
  const oscs: OscillatorNode[] = []
  r.partials.forEach((p, i) => {
    const a = amps[i] ?? 0
    const sides = p.spread ? [-p.spread, p.spread] : [0]
    sides.forEach((side, j) => {
      const o = ctx.createOscillator()
      o.type = 'sine'
      o.frequency.value = r.hz * p.ratio
      o.detune.value = cents + side
      const g = ctx.createGain()
      g.gain.value = a
      o.connect(g)
      g.connect(env)
      // the pair starts in different phases, so its beating does not begin at a maximum
      o.start(t0 + j * (0.25 / (r.hz * p.ratio)))
      o.stop(t0 + r.duration + 0.05)
      oscs.push(o)
    })
  })
  const last = oscs[oscs.length - 1]
  if (last) {
    last.onended = () => {
      opts.onEnded?.()
      for (const node of [env, lp, level]) {
        try {
          node.disconnect()
        } catch {
          /* already */
        }
      }
    }
  }
  return r.duration
}
