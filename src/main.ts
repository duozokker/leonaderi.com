import './style.css'
import { NARROW_BELOW } from './ascii/render.ts'
import { createStage } from './ascii/stage.ts'
import { berlinClock, createClock } from './clock.ts'
import { scenes } from './figure/index.ts'
import { initGloss } from './gloss.ts'
import { initMotion, motionAllowed, onMotionChange } from './motion.ts'
import * as sound from './sound/index.ts'
import { isNight, sunAt } from './sun.ts'

type Play = (name: string, opts?: { rate?: number }) => boolean
/** The sound module's names are being remade: ask by name, a missing sound just stays silent. */
const play: Play = (name, opts) => {
  try {
    return (sound.play as unknown as Play)(name, opts)
  } catch {
    return false
  }
}
/** Optional exports of the sound module, called only when they exist. */
const optional = (name: string): void => {
  const fn = (sound as unknown as Record<string, unknown>)[name]
  if (typeof fn === 'function') {
    try {
      fn()
    } catch {
      // silent, not broken
    }
  }
}

const clock = createClock(location.search)
const theme = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')

const stage = createStage({
  scenes,
  clock: () => clock.now(),
  sun: sunAt,
  isNight,
  play: (name) => play(name),
  narrowBelow: NARROW_BELOW,
  onNight(night) {
    document.documentElement.classList.toggle('night', night)
    theme?.setAttribute('content', night ? '#09090a' : '#fcfcfc')
  },
})

initMotion()
initGloss()
onMotionChange((allowed) => stage.setStill(!allowed))
sound.initSound()

// The clock beside "Berlin": the bottom of the sheet is the present.
const clockEl = document.querySelector<HTMLElement>('[data-clock]')
const showTime = (): void => {
  if (clockEl) clockEl.textContent = ` ${berlinClock(clock.now())}`
  setTimeout(showTime, 1000 - (Date.now() % 1000) + 5)
}
showTime()

// ---------- sound: soft ticks on links and rows (fine pointers only), a click on activation

const fine = matchMedia('(hover: hover) and (pointer: fine)')
let lastTick = 0
document.addEventListener('pointerover', (e) => {
  if (e.pointerType !== 'mouse' || !fine.matches) return
  const target = (e.target as Element).closest('a, button, .rows > li, .works > li')
  if (!target || target.contains(e.relatedTarget as Node | null)) return
  const now = performance.now()
  if (now - lastTick < 90) return
  lastTick = now
  play(`tick_${1 + Math.floor(Math.random() * 3)}`)
})
document.addEventListener('click', (e) => {
  const target = (e.target as Element).closest('a, button')
  if (!target || target.hasAttribute('data-sound-toggle')) return
  play(target.hasAttribute('data-motion-toggle') ? 'toggle' : 'select')
})

// ---------- one piano note the first time each city comes into view, higher as the story goes back

const CITIES: Record<string, number> = { berlin: 0, darmstadt: 2, mainz: 4 }
const arrived = new Set<string>()
const cities = new IntersectionObserver(
  (entries) => {
    for (const entry of entries) {
      const id = entry.target.id
      if (!entry.isIntersecting || arrived.has(id)) continue
      if (play('piano', { rate: sound.pentatonic(CITIES[id] ?? 0) })) arrived.add(id)
    }
  },
  { threshold: 0.35 },
)
for (const id of Object.keys(CITIES)) {
  const el = document.getElementById(id)
  if (el) cities.observe(el)
}

// ---------- the sky's music: once the sky has filled most of the window for four seconds

const sky = document.getElementById('sky')
let skyTimer = 0
let ambient = false
const stopAmbient = (): void => {
  clearTimeout(skyTimer)
  skyTimer = 0
  if (ambient) optional('stopAmbient')
  ambient = false
}
if (sky) {
  new IntersectionObserver(
    ([entry]) => {
      const filled = entry ? entry.intersectionRect.height / innerHeight : 0
      if (filled >= 0.6 && !skyTimer && !ambient && !document.hidden) {
        skyTimer = window.setTimeout(() => {
          skyTimer = 0
          ambient = true
          optional('startAmbient')
        }, 4000)
      } else if (filled < 0.6) stopAmbient()
    },
    { threshold: [0, 0.2, 0.4, 0.6, 0.8, 1] },
  ).observe(sky)
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) stopAmbient()
})

// for the screenshots and the timing in README.md
Object.assign(window, { __stage: stage, __motion: motionAllowed })
