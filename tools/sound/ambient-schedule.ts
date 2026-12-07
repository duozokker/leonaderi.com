// Print the sky music's schedule as JSON: node tools/sound/ambient-schedule.ts [seed] [seconds] [firstIn]
// The real composer (src/sound/ambient.ts) writes it; render_ambient.py turns it into audio. Each gain already
// carries what the site adds: the softer first phrases (entryGain) and the channel's fade from silence.
import { FIRST_MIN, createComposer, entryGain, mulberry32 } from '../../src/sound/ambient.ts'
import { AMBIENT_FADE_IN } from '../../src/sound/sky-gate.ts'

const seed = Number(process.argv[2] ?? 1)
const total = Number(process.argv[3] ?? 120)
const first = Number(process.argv[4] ?? FIRST_MIN)
const composer = createComposer(mulberry32(seed))
const fade = (t: number): number => Math.min(1, t / AMBIENT_FADE_IN) ** 2 // fadeCurve rising: the square of time
const notes: { time: number; pitch: number; gain: number; motif: string }[] = []
let k = 0
for (let t = first; t < total; k++) {
  const p = composer.next()
  for (const n of p.notes) {
    const at = t + n.time
    if (at < total) notes.push({ ...n, time: Math.round(at * 1000) / 1000, gain: Math.round(n.gain * entryGain(k) * fade(at) * 10000) / 10000, motif: p.motif })
  }
  t += p.notes.reduce((m, n) => Math.max(m, n.time), 0) + p.rest
}
process.stdout.write(JSON.stringify({ seed, total, notes }) + '\n')
