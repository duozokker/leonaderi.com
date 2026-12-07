/**
 * The moment the sheet shows. Normally now; a query lets anyone look at other hours:
 *
 *   ?at=2026-06-21T12:00   a moment in Berlin time; the clock runs on from there
 *   ?fast=2                hours per second (2: a whole day in twelve seconds), from now or from ?at
 */

export type Clock = { now(): Date; readonly fast: boolean }

const PARTS = {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
} as const
const BERLIN_WALL = new Intl.DateTimeFormat('en-GB', { ...PARTS, timeZone: 'Europe/Berlin' })
const UTC_WALL = new Intl.DateTimeFormat('en-GB', { ...PARTS, timeZone: 'UTC' })
const MAX_HOURS_PER_SECOND = 24

/** The moment at which the clocks in Berlin show this wall time (month 1..12). */
export function berlinTime(y: number, mo: number, d: number, h = 0, mi = 0, s = 0): Date {
  const guess = new Date(Date.UTC(y, mo - 1, d, h, mi, s))
  // Berlin is one or two hours ahead of UTC: take the offset that maps back onto the same wall time.
  for (const offset of [1, 2]) {
    const candidate = new Date(guess.getTime() - offset * 3_600_000)
    if (BERLIN_WALL.format(candidate) === UTC_WALL.format(guess)) return candidate
  }
  return new Date(guess.getTime() - 3_600_000)
}

/** Reads ?at and ?fast. `real` is the real clock in milliseconds, so the clock can be tested. */
export function createClock(search: string, real: () => number = Date.now): Clock {
  const q = new URLSearchParams(search)
  const at = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(q.get('at') ?? '')
  const speed = Number(q.get('fast'))
  const fast = Number.isFinite(speed) ? Math.min(MAX_HOURS_PER_SECOND, Math.max(0, speed)) : 0
  const start = real()
  const n = (i: number): number => Number(at?.[i] ?? 0)
  const origin = at ? berlinTime(n(1), n(2), n(3), n(4), n(5), n(6)).getTime() : start
  const rate = fast > 0 ? fast * 3600 : 1
  return {
    fast: fast > 0,
    now: () => {
      const current = real()
      const date = new Date(origin + (current - start) * rate)
      return Number.isNaN(date.getTime()) ? new Date(current) : date
    },
  }
}

const TIME_OPTIONS = {
  timeZone: 'Europe/Berlin',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
} as const
const TIME = new Intl.DateTimeFormat('en-GB', { ...TIME_OPTIONS, second: '2-digit' })
const MINUTES = new Intl.DateTimeFormat('en-GB', TIME_OPTIONS)

/** "22:14:03": the time in Berlin. */
export function berlinClock(date: Date, seconds = true): string {
  return (seconds ? TIME : MINUTES).format(date)
}
