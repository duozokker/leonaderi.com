/**
 * When the sky music may play: only when the reader is really in the sky. The sky must fill at least SKY_FILL of
 * the window, without a break, for SKY_DWELL_MS; then the music starts (and fades in over AMBIENT_FADE_IN seconds,
 * see index.ts). It stops (fading out over AMBIENT_FADE_OUT) when the sky fills less than SKY_LEAVE of the window
 * or the tab is hidden. The gap between SKY_FILL and SKY_LEAVE keeps a small scroll from switching it on and off.
 */

export const SKY_FILL = 0.85
export const SKY_LEAVE = 0.7
export const SKY_DWELL_MS = 8000
/** seconds from silence to full level */
export const AMBIENT_FADE_IN = 10
/** seconds from wherever it is to silence */
export const AMBIENT_FADE_OUT = 3

/** the fraction of a window `height` tall that an element spanning [top, bottom] (viewport px) covers */
export function skyFill(top: number, bottom: number, height: number): number {
  if (!(height > 0)) return 0
  const seen = Math.min(bottom, height) - Math.max(top, 0)
  return Math.max(0, Math.min(1, seen / height))
}

export interface SkyGateOptions {
  start(): void
  stop(): void
  setTimeout?: (fn: () => void, ms: number) => unknown
  clearTimeout?: (id: unknown) => void
}

/** feed it the fill and visibility whenever they may have changed; it calls start and stop */
export function createSkyGate(o: SkyGateOptions) {
  const set = o.setTimeout ?? ((fn: () => void, ms: number) => setTimeout(fn, ms))
  const clear = o.clearTimeout ?? ((id: unknown) => clearTimeout(id as ReturnType<typeof setTimeout>))
  let timer: unknown = null
  let playing = false

  const wait = (): void => {
    if (timer !== null) clear(timer)
    timer = null
  }

  return {
    update(fill: number, hidden: boolean): void {
      if (playing) {
        if (hidden || fill < SKY_LEAVE) {
          playing = false
          o.stop()
        }
        return
      }
      if (hidden || fill < SKY_FILL) {
        wait()
        return
      }
      if (timer !== null) return
      timer = set(() => {
        timer = null
        playing = true
        o.start()
      }, SKY_DWELL_MS)
    },
    get playing(): boolean {
      return playing
    },
    dispose(): void {
      wait()
      if (playing) o.stop()
      playing = false
    },
  }
}
