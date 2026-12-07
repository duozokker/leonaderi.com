import { NARROW_BELOW } from './ascii/render.ts'
import { createStage } from './ascii/stage.ts'
import { berlinClock, createClock } from './clock.ts'
import { scenes } from './figure/index.ts'
import { initFit } from './fit.ts'
import { initGloss } from './gloss.ts'
import { initMotion, motionAllowed, onMotionChange } from './motion.ts'
import * as sound from './sound/index.ts'
import { createSkyGate, skyFill } from './sound/sky-gate.ts'
import { isNight, sunAt } from './sun.ts'

type Play = (name: string) => boolean
/** The scenes ask by name (stone, bell, rocket ...); a name the sound module does not know stays silent. */
const play: Play = (name) => {
  try {
    return (sound.play as unknown as Play)(name)
  } catch {
    return false
  }
}

const clock = createClock(location.search)

const stage = createStage({
  scenes,
  clock: () => clock.now(),
  sun: sunAt,
  isNight,
  play: (name) => play(name),
  narrowBelow: NARROW_BELOW,
})

initMotion()
initGloss(stage.setHighlight)
initFit()
document.documentElement.classList.add('js')
document.dispatchEvent(new Event('rowsready'))
sound.initSound()

// The clock beside "Berlin": the bottom of the sheet is the present.
const clockEl = document.querySelector<HTMLElement>('[data-clock]')
let clockTimer: number
onMotionChange((allowed) => {
  stage.setStill(!allowed)
  clearTimeout(clockTimer)
  if (!clockEl) return
  const period = allowed ? 1000 : 60_000
  const showTime = (): void => {
    clockEl.textContent = ` ${berlinClock(clock.now(), allowed)}`
    clockTimer = window.setTimeout(showTime, period - (Date.now() % period) + 5)
  }
  showTime()
})

// ---------- sound. Reading is silent: no sound on hover, on links or buttons, or when a city comes into view.
// The scenes ask for their few sounds through the stage; here only the sky's music is started and stopped.

// The sky's music: only once the sky has filled at least 85% of the window for eight seconds (sound/sky-gate.ts).
const sky = document.getElementById('sky')
if (sky) {
  const gate = createSkyGate({ start: sound.startAmbient, stop: sound.stopAmbient })
  let queued = false
  const check = (): void => {
    queued = false
    const r = sky.getBoundingClientRect()
    gate.update(skyFill(r.top, r.bottom, innerHeight), document.hidden)
  }
  const soon = (): void => {
    if (queued) return
    queued = true
    requestAnimationFrame(check)
  }
  addEventListener('scroll', soon, { passive: true })
  addEventListener('resize', soon, { passive: true })
  // rAF does not run in a hidden tab: answer visibility at once
  document.addEventListener('visibilitychange', check)
  check()
}

// for the screenshots and the timing in README.md
Object.assign(window, { __stage: stage, __motion: motionAllowed })
