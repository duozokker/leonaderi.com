// The audition page's script: the site's own engine (src/sound) on the site's own files, embedded as base64 so the
// page also works from the file system. Bundled by tools/sound/lab/build-lab.mjs.
import palette from '../../../src/sound/palette.json'
import { SOUND_NAMES, paletteOptions, pentatonic, pianoSample, type Palette } from '../../../src/sound/index.ts'
import { createAmbient } from '../../../src/sound/ambient.ts'
import { createUiSound, pickVariant } from '../../../src/sound/ui-sound.ts'

declare global {
  interface Window {
    SOUND_SPRITES: Record<string, { type: string; base64: string }>
  }
}

const blobUrl = ({ type, base64 }: { type: string; base64: string }): string => {
  const bin = atob(base64)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return URL.createObjectURL(new Blob([bytes], { type }))
}

const base = paletteOptions(palette as unknown as Palette, '/')
const urls: Record<string, string> = {}
for (const id of Object.keys(base.sprites)) urls[id] = blobUrl(window.SOUND_SPRITES[id]!)
const engine = createUiSound({ ...base, sprites: urls, eager: ['ui', 'scene'], storageKey: 'sound-lab' })
engine.bind(document)
engine.setEnabled(true)

const status = document.getElementById('status')!
let ready = false

/** play, and on the very first clicks (the audio is still waking up) try again for a moment */
function hear(name: string, opts: { rate?: number; gain?: number; when?: number } = {}, tries = 40): void {
  const play = (): boolean => {
    if (name === 'piano') {
      const s = pianoSample(opts.rate)
      return engine.play(s.name, { ...opts, rate: s.rate })
    }
    return engine.play(name, opts)
  }
  if (play()) {
    ready = true
    status.textContent = 'ready'
  } else if (!ready && tries > 0) {
    status.textContent = 'waking the audio...'
    setTimeout(() => hear(name, opts, tries - 1), 60)
  }
}

const row = (id: string): HTMLElement => document.getElementById(id)!
const button = (parent: HTMLElement, label: string, fn: () => void, title = ''): HTMLButtonElement => {
  const b = document.createElement('button')
  b.type = 'button'
  b.textContent = label
  if (title) b.title = title
  b.addEventListener('click', fn)
  parent.append(b)
  return b
}

for (const name of SOUND_NAMES) button(row('sounds'), name, () => hear(name))

const NOTE = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
const noteName = (midi: number): string => `${NOTE[midi % 12]}${Math.floor(midi / 12) - 1}`
for (let step = -5; step <= 10; step++) {
  const midi = Math.round(57 + 12 * Math.log2(pentatonic(step)))
  button(row('pentatonic'), noteName(midi), () => hear('piano', { rate: pentatonic(step) }), `pentatonic(${step})`)
}
for (const midi of [37, 40, 42, 44, 45, 47, 49, 51, 52, 54, 55, 56, 57, 59, 61, 63, 64, 66, 68, 69, 71, 73]) {
  button(row('dorian'), noteName(midi), () => hear('piano', { rate: 2 ** ((midi - 57) / 12) }), midi === 55 ? 'the bitter neighbour' : '')
}

let last = -1
button(row('ticks'), 'ten ticks', () => {
  for (let i = 0; i < 10; i++) {
    setTimeout(() => {
      last = pickVariant(3, last)
      hear(`tick_${last + 1}`, {}, 0)
    }, i * 120)
  }
})
button(row('ticks'), 'ten ticks, fast', () => {
  for (let i = 0; i < 10; i++) setTimeout(() => hear(`tick_${(last = pickVariant(3, last)) + 1}`, {}, 0), i * 55)
})

const ambient = createAmbient({
  note: (rate, gain, when) => {
    const s = pianoSample(rate)
    return engine.play(s.name, { rate: s.rate, gain, when })
  },
  now: () => engine.now(),
  enabled: () => engine.isEnabled(),
  firstIn: 0.5,
})
const sky = button(row('sky'), 'sky music: start', () => {
  if (ambient.isRunning()) ambient.stop()
  else ambient.start()
  sky.textContent = ambient.isRunning() ? 'sky music: stop (notes ring out)' : 'sky music: start'
})
