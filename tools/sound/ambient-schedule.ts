// Print the sky music's schedule as JSON: node tools/sound/ambient-schedule.ts [seed] [seconds] [firstIn]
// The real composer (src/sound/ambient.ts) writes it; render_ambient.py turns it into audio.
import { createComposer, mulberry32 } from '../../src/sound/ambient.ts'

const seed = Number(process.argv[2] ?? 1)
const total = Number(process.argv[3] ?? 120)
const first = Number(process.argv[4] ?? 3)
const composer = createComposer(mulberry32(seed))
const notes: { time: number; pitch: number; gain: number; motif: string }[] = []
for (let t = first; t < total; ) {
  const p = composer.next()
  for (const n of p.notes) if (t + n.time < total) notes.push({ ...n, time: Math.round((t + n.time) * 1000) / 1000, motif: p.motif })
  t += p.notes.reduce((m, n) => Math.max(m, n.time), 0) + p.rest
}
process.stdout.write(JSON.stringify({ seed, total, notes }) + '\n')
