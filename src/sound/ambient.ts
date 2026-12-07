/**
 * Sky music: a small generative player in the manner of Breath of the Wild's field music (Manaka Kataoka): a solo
 * piano plays a fragment of one to five notes, rubato, lets it ring, and is silent for a long time. No pulse, no loop
 * you could learn. It is played on the site's own `piano` samples, never a recorded track.
 *
 * Colour: F# Dorian (F# G# A B C# D# E). A minor mode, so dark; its raised sixth (D#) keeps it from sadness and,
 * heard from A, it is A Lydian, the bright, sacred colour. The circle's tones (C#3, the open fifth F#2 + C#3) sit
 * inside it, so nothing heard during the music clashes with it. One foreign note, G natural (a
 * semitone over the tonic, the Phrygian second), appears in two motifs only, and always falls to F#: the bitter
 * neighbour, the decay.
 *
 * Composed, not random: the phrases come from hand-written motifs; the dice choose which motif, a diatonic
 * transposition that keeps it in the register, small changes (a note dropped or moved an octave, a last note held),
 * the rubato and the touch. None of the last three motifs comes back (when the rules leave a choice), a long phrase is followed by a short one and a longer
 * silence, and the bitter motifs ask for a resolving one next.
 *
 * Pure parts (tested): mulberry32, createComposer, entryGain. The player (createAmbient) only schedules what the
 * composer writes, a note at a time just before it is due, so stop() cuts nothing (the fade-out is the channel's,
 * see index.ts).
 *
 * It never startles: the first phrase waits FIRST_MIN..FIRST_MAX seconds (deep inside the channel's ten-second fade
 * from silence), and the first phrases are played softer (entryGain), so the first notes are the quietest.
 */

export interface AmbientNote {
  /** seconds from the start of the phrase */
  time: number;
  /** MIDI note number (A3 = 57) */
  pitch: number;
  /** linear gain on top of the piano's own level, at most GAIN_CEILING */
  gain: number;
}

export interface Phrase {
  motif: string;
  notes: AmbientNote[];
  /** seconds of silence after the phrase's last note starts and before the next phrase begins */
  rest: number;
}

/** F# Dorian, in semitones from F# */
export const DORIAN = [0, 2, 3, 5, 7, 9, 10] as const;
export const TONIC = 54; // F#3
export const BITTER = 55; // G3: the one foreign note
/** the register of the music (MIDI): F#2 .. C#5, with single low notes down to C#2 */
export const LOW = 37;
export const LOWEST_PHRASE = 42;
export const HIGHEST = 73;
/** never louder than this (a `piano` played by an interaction is 1) */
export const GAIN_CEILING = 0.32;
/** silence between phrases, seconds */
export const REST_MIN = 9;
export const REST_MAX = 32;
/** a phrase lasts at most this long from its first onset to its last */
export const PHRASE_MAX = 7;
/** seconds before the first phrase */
export const FIRST_MIN = 3;
export const FIRST_MAX = 6;
/** the first phrases after a start are played this much softer (then 1) */
export const ENTRY = [0.4, 0.65, 0.85] as const;

/** the gain of the n-th phrase after a start (0-based): the first ones softer */
export function entryGain(n: number): number {
  return ENTRY[n] ?? 1;
}

/** every pitch the music may play */
export function pitchSet(): number[] {
  const out: number[] = [];
  const scale: readonly number[] = DORIAN;
  for (let p = LOW; p <= HIGHEST; p++) if (scale.includes((((p - TONIC) % 12) + 12) % 12)) out.push(p);
  return [...out, BITTER].sort((a, b) => a - b);
}

/** the MIDI note of a scale degree of F# Dorian, counted from F#3 (degree 0); 'b2' is G natural over F#3 */
export function degree(d: number | 'b2'): number {
  if (d === 'b2') return BITTER;
  const o = Math.floor(d / 7);
  return TONIC + 12 * o + DORIAN[((d % 7) + 7) % 7]!;
}

type Step = number | 'b2';
interface Motif {
  name: string;
  /** scale degrees; an array inside is a chord (struck together, very slightly spread) */
  steps: (Step | Step[])[];
  /** seconds between onsets, before rubato */
  pace: number;
  /** diatonic transpositions it may take (degrees) */
  moves: number[];
  /** 'resolve': prefer a phrase ending on F# or C# next; 'short': the next phrase is short */
  then?: 'resolve' | 'short';
  weight: number;
}

/** the hand-written motifs (degrees of F# Dorian from F#3) */
export const MOTIFS: readonly Motif[] = [
  { name: 'open', steps: [0, 4, 8], pace: 0.9, moves: [0, -3, 2], weight: 3 }, // F# C# G#: fifths, holy
  { name: 'fall', steps: [6, 4, 3], pace: 0.75, moves: [0, -2, 1], weight: 3 }, // E C# B, settles on the fourth
  { name: 'light', steps: [2, 5, 4], pace: 1.0, moves: [0, -7], weight: 2 }, // A D# C#: the Dorian sixth, Lydian over A
  { name: 'arc', steps: [3, 6, 7, 4], pace: 0.7, moves: [0, -3], weight: 2 }, // B E F# C#
  { name: 'five', steps: [0, 2, 6, 5, 3], pace: 0.62, moves: [0, -7], weight: 1, then: 'short' }, // F# A E D# B
  { name: 'echo', steps: [4, 3, 4, 3], pace: 0.55, moves: [0, -2, 3], weight: 2 }, // C# B, then again, softer
  { name: 'ask', steps: [4, 5], pace: 1.2, moves: [0, -3], weight: 2, then: 'resolve' }, // C# D#, left hanging
  { name: 'bitter', steps: [2, 'b2', 0], pace: 0.95, moves: [0], weight: 1, then: 'resolve' }, // A G F#
  { name: 'turn', steps: [0, 'b2', 0, -3], pace: 0.8, moves: [0], weight: 1, then: 'resolve' }, // F# G F# C#
  { name: 'deep', steps: [-7], pace: 1, moves: [0, -3, -1], weight: 2 }, // one low note: F#2 (C#2, E2)
  { name: 'fifth', steps: [[-7, -3]], pace: 1, moves: [0, 1, 3], weight: 1 }, // F#2 + C#3, quiet
  { name: 'seventh', steps: [[-4, 2]], pace: 1, moves: [0, 1], weight: 1 }, // B2 + A3, quiet
  { name: 'home', steps: [4, 0], pace: 1.1, moves: [0, -7], weight: 2 }, // C# F#: the answer
];

const RESOLVING = new Set(['home', 'fall', 'deep', 'fifth', 'open']);
const SHORT = new Set(['deep', 'fifth', 'seventh', 'home', 'ask']);

/** a small seeded random source in [0, 1) */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const flat = (s: Step | Step[]): Step[] => (Array.isArray(s) ? s : [s]);
const move = (s: Step, by: number): Step => (s === 'b2' ? s : s + by);

/** the composer: each next() writes one phrase and the silence after it */
export function createComposer(rnd: () => number = Math.random) {
  const recent: string[] = []; // the last three motifs: none of them comes back yet
  let want: Motif['then'];
  const between = (a: number, b: number): number => a + (b - a) * rnd();
  const pick = <T>(xs: readonly T[]): T => xs[Math.min(xs.length - 1, Math.floor(rnd() * xs.length))]!;

  function choose(): Motif {
    let pool = MOTIFS.filter((m) => m.name !== recent[recent.length - 1]);
    if (want === 'resolve') pool = pool.filter((m) => RESOLVING.has(m.name));
    if (want === 'short') pool = pool.filter((m) => SHORT.has(m.name));
    const fresh = pool.filter((m) => !recent.includes(m.name));
    if (fresh.length) pool = fresh;
    const total = pool.reduce((s, m) => s + m.weight, 0);
    let r = rnd() * total;
    for (const m of pool) if ((r -= m.weight) < 0) return m;
    return pool[pool.length - 1]!;
  }

  function fits(m: Motif, by: number): boolean {
    const ps = m.steps.flatMap(flat).map((s) => degree(move(s, by)));
    const single = m.steps.length === 1 && flat(m.steps[0]!).length === 1;
    return Math.min(...ps) >= (single ? LOW : LOWEST_PHRASE) && Math.max(...ps) <= HIGHEST;
  }

  function next(): Phrase {
    const m = choose();
    const moves = m.moves.filter((by) => fits(m, by));
    const by = moves.length ? pick(moves) : 0;
    const steps = m.steps.map((s) => flat(s).map((x) => move(x, by)));
    // variation: drop an inner note of a long motif, or put one an octave down (when it stays in the register);
    // the motifs with the bitter G are played as written, so the G always falls to F#
    const fixed = steps.some((g) => g.includes('b2'));
    if (!fixed && steps.length >= 4 && rnd() < 0.3) steps.splice(1 + Math.floor(rnd() * (steps.length - 2)), 1);
    if (!fixed && steps.length >= 3 && rnd() < 0.18) {
      const i = 1 + Math.floor(rnd() * (steps.length - 1));
      const down = steps[i]!.map((x) => (x === 'b2' ? x : x - 7));
      if (down.every((x) => degree(x) >= LOWEST_PHRASE)) steps[i] = down;
    }
    const echo = m.name === 'echo';
    const chord = steps.length === 1 && steps[0]!.length > 1;
    const base = chord || m.name === 'deep' ? between(0.14, 0.2) : between(0.2, GAIN_CEILING);
    const notes: AmbientNote[] = [];
    let t = 0;
    steps.forEach((group, i) => {
      if (i > 0) {
        let gap = m.pace * between(0.78, 1.32); // rubato
        if (echo && i === 2) gap += between(0.6, 1.2); // the echo waits before it answers
        if (i === steps.length - 1 && rnd() < 0.35) gap *= 1.35; // a last note held back
        t += gap;
      }
      const fadeBy = echo && i >= 2 ? 0.55 : Math.pow(0.86, i);
      group.forEach((s, j) => {
        const g = Math.min(GAIN_CEILING, base * fadeBy * between(0.88, 1.06) * (j > 0 ? 0.8 : 1));
        notes.push({ time: Math.min(PHRASE_MAX, t + j * between(0.02, 0.06)), pitch: degree(s), gain: Math.round(g * 1000) / 1000 });
      });
    });
    // silence: longer after long phrases; now and then very long
    let rest = between(REST_MIN, 20) + Math.max(0, steps.length - 2) * between(1, 2.5);
    if (rnd() < 0.18) rest += between(6, 12);
    rest = Math.min(REST_MAX, Math.max(REST_MIN, rest));
    recent.push(m.name);
    if (recent.length > 3) recent.shift();
    want = m.then;
    return { motif: m.name, notes, rest: Math.round(rest * 100) / 100 };
  }

  return { next };
}

/* ------------------------------------------------------------------ the player */

export interface AmbientDeps {
  /** play one piano note at `when` (AudioContext seconds) with a playbackRate relative to A3 and a gain */
  note(rate: number, gain: number, when: number): boolean;
  /** AudioContext clock, or null before the first click */
  now(): number | null;
  /** whether sound is wanted at all (the visitor's switch) */
  enabled(): boolean;
  /** called when a phrase begins: fetch the piano if it is not there yet */
  prepare?: () => void;
  rnd?: () => number;
  /** seconds before the first phrase. Default FIRST_MIN to FIRST_MAX */
  firstIn?: number;
  setTimeout?: (fn: () => void, ms: number) => unknown;
  clearTimeout?: (id: unknown) => void;
}

const LOOKAHEAD = 0.12; // s: a note is handed to Web Audio this long before it sounds

/** start() / stop(), both idempotent. Notes are scheduled one by one, so stop() lets ringing notes ring. */
export function createAmbient(d: AmbientDeps) {
  const rnd = d.rnd ?? Math.random;
  const set = d.setTimeout ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const clear = d.clearTimeout ?? ((id: unknown) => clearTimeout(id as ReturnType<typeof setTimeout>));
  const composer = createComposer(rnd);
  const timers = new Set<unknown>();
  let running = false;
  let phrases = 0; // since the last start

  const after = (s: number, fn: () => void): void => {
    const id = set(() => {
      timers.delete(id);
      if (running) fn();
    }, Math.max(0, s * 1000));
    timers.add(id);
  };

  function phrase(): void {
    d.prepare?.();
    const p = composer.next();
    const entry = entryGain(phrases++);
    // without a clock (no click yet) or with sound off, the phrase passes in silence: the music keeps its time
    for (const n of p.notes) {
      after(Math.max(0, n.time - LOOKAHEAD), () => {
        const t = d.now();
        if (t === null || !d.enabled()) return;
        d.note(2 ** ((n.pitch - 57) / 12), Math.round(n.gain * entry * 1000) / 1000, t + LOOKAHEAD);
      });
    }
    const end = p.notes.reduce((m, n) => Math.max(m, n.time), 0);
    after(end + p.rest, phrase);
  }

  return {
    start(): void {
      if (running) return;
      running = true;
      phrases = 0;
      after(d.firstIn ?? FIRST_MIN + (FIRST_MAX - FIRST_MIN) * rnd(), phrase);
    },
    stop(): void {
      running = false;
      timers.forEach((id) => clear(id));
      timers.clear();
    },
    isRunning: (): boolean => running,
  };
}
