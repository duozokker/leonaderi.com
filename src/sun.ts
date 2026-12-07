import type { Sun } from './ascii/types.ts'

/** Berlin, where the sun is taken from. */
export const BERLIN = { lat: 52.52, lon: 13.405 } as const

/** The sun counts as set once its centre is this far below the horizon (refraction and its radius). */
export const SUNSET = (-0.833 * Math.PI) / 180

/**
 * Where the sun stands, from the low-precision formulas of the Astronomical Almanac (good to about a
 * tenth of a degree, plenty for a shadow). `az` runs clockwise from north, `el` is negative below the horizon.
 */
export function sunAt(date: Date, lat: number = BERLIN.lat, lon: number = BERLIN.lon): Sun {
  const rad = Math.PI / 180
  const d = (date.getTime() - Date.UTC(2000, 0, 1, 12)) / 864e5
  const g = (357.529 + 0.98560028 * d) * rad
  const q = 280.459 + 0.98564736 * d
  const L = (q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * rad
  const e = (23.439 - 0.00000036 * d) * rad
  const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L))
  const dec = Math.asin(Math.sin(e) * Math.sin(L))
  const gmst = (((18.697374558 + 24.06570982441908 * d) % 24) + 24) % 24
  const ha = (gmst * 15 + lon) * rad - ra
  const phi = lat * rad
  const el = Math.asin(Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(ha))
  const az = Math.atan2(-Math.sin(ha), Math.tan(dec) * Math.cos(phi) - Math.sin(phi) * Math.cos(ha))
  return { el, az: (az + 2 * Math.PI) % (2 * Math.PI) }
}

/** Night over Berlin: the sun has set. */
export function isNight(sun: Sun): boolean {
  return sun.el < SUNSET
}
