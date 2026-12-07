/**
 * Whether things may move. Motion is allowed when the visitor has not asked the system for reduced motion
 * and has not switched it off with the "motion" button (remembered in localStorage).
 */

const KEY = 'motion'
const reduce = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null

type Listener = (allowed: boolean) => void

const listeners = new Set<Listener>()
let switchedOff = read() === 'off'

function read(): string | null {
  try {
    return localStorage.getItem(KEY)
  } catch {
    return null
  }
}

export function motionAllowed(): boolean {
  return !switchedOff && !reduce?.matches
}

/** Calls `fn` now and whenever the answer of `motionAllowed` changes. Returns a function that stops it. */
export function onMotionChange(fn: Listener): () => void {
  listeners.add(fn)
  fn(motionAllowed())
  return () => listeners.delete(fn)
}

function announce(): void {
  const allowed = motionAllowed()
  for (const fn of listeners) fn(allowed)
}

/** Wires the "motion on / motion off" button and the system setting. */
export function initMotion(): void {
  const button = document.querySelector<HTMLButtonElement>('[data-motion-toggle]')
  const label = (): void => {
    if (!button) return
    button.textContent = motionAllowed() ? 'motion on' : 'motion off'
    button.setAttribute('aria-pressed', String(motionAllowed()))
  }
  if (button) {
    // With the system asking for reduced motion there is nothing to switch.
    button.hidden = Boolean(reduce?.matches)
    button.addEventListener('click', () => {
      switchedOff = !switchedOff
      try {
        localStorage.setItem(KEY, switchedOff ? 'off' : 'on')
      } catch {
        // Private mode: the choice lasts for this visit.
      }
      label()
      announce()
    })
  }
  reduce?.addEventListener('change', () => {
    if (button) button.hidden = reduce.matches
    label()
    announce()
  })
  label()
}
