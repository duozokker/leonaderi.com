// The audition page's script: the site's own engine (src/sound) on the site's own files, embedded as base64 so the
// page also works from the file system. Bundled by tools/sound/lab/build-lab.mjs.
import palette from '../../../src/sound/palette.json'
import { SKY_CHANNEL, SOUND_NAMES, paletteOptions, pianoSample, type Palette } from '../../../src/sound/index.ts'
import { createAmbient } from '../../../src/sound/ambient.ts'
import { createEngine } from '../../../src/sound/engine.ts'
import { AMBIENT_FADE_IN, AMBIENT_FADE_OUT } from '../../../src/sound/sky-gate.ts'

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
const engine = createEngine({ ...base, sprites: urls, storageKey: 'sound-lab' })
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

for (const name of SOUND_NAMES) if (name !== 'piano') button(row('sounds'), name, () => hear(name))

const NOTE = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
const noteName = (midi: number): string => `${NOTE[midi % 12]}${Math.floor(midi / 12) - 1}`
for (const midi of [37, 40, 42, 44, 45, 47, 49, 51, 52, 54, 55, 56, 57, 59, 61, 63, 64, 66, 68, 69, 71, 73]) {
  button(row('dorian'), noteName(midi), () => hear('piano', { rate: 2 ** ((midi - 57) / 12), gain: 0.32 }), midi === 55 ? 'the bitter neighbour' : '')
}

// the ring turned by hand: a tooth every 40 ms for three seconds; the engine lets a stone through every 700 ms
button(row('ring'), 'turn the ring for three seconds', () => {
  for (let i = 0; i < 75; i++) setTimeout(() => hear('stone', {}, 0), i * 40)
})

const ambient = createAmbient({
  note: (rate, gain, when) => {
    const s = pianoSample(rate)
    return engine.play(s.name, { rate: s.rate, gain, when, channel: SKY_CHANNEL })
  },
  now: () => engine.now(),
  enabled: () => engine.isEnabled(),
})
const sky = button(row('sky'), 'sky music: start', () => {
  if (ambient.isRunning()) {
    ambient.stop()
    engine.fade(SKY_CHANNEL, 0, AMBIENT_FADE_OUT)
  } else {
    engine.fade(SKY_CHANNEL, 1, AMBIENT_FADE_IN)
    ambient.start()
  }
  sky.textContent = ambient.isRunning() ? `sky music: stop (fades out over ${AMBIENT_FADE_OUT} s)` : 'sky music: start'
})
