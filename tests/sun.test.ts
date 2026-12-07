import { describe, expect, it } from 'vitest'
import { berlinClock, berlinTime, createClock } from '../src/clock.ts'
import { isNight, sunAt } from '../src/sun.ts'

const deg = (rad: number): number => (rad * 180) / Math.PI

describe('the sun over Berlin', () => {
  it('stands about 61 degrees high at noon on the summer solstice, in the south', () => {
    // solar noon in Berlin is about 13:07 summer time
    const sun = sunAt(berlinTime(2026, 6, 21, 13, 7))
    expect(deg(sun.el)).toBeGreaterThan(60.4)
    expect(deg(sun.el)).toBeLessThan(61.4)
    expect(deg(sun.az)).toBeGreaterThan(175)
    expect(deg(sun.az)).toBeLessThan(185)
  })

  it('stands about 14 degrees high at noon on the winter solstice', () => {
    const sun = sunAt(berlinTime(2026, 12, 21, 12, 8))
    expect(deg(sun.el)).toBeGreaterThan(13.5)
    expect(deg(sun.el)).toBeLessThan(14.6)
  })

  it('is below the horizon at midnight, all year', () => {
    for (let month = 1; month <= 12; month++) {
      const sun = sunAt(berlinTime(2026, month, 15, 0, 0))
      expect(sun.el).toBeLessThan(0)
      expect(isNight(sun)).toBe(true)
    }
  })

  it('rises in the east and sets in the west', () => {
    const morning = sunAt(berlinTime(2026, 3, 20, 7, 30))
    const evening = sunAt(berlinTime(2026, 3, 20, 18, 30))
    expect(deg(morning.az)).toBeGreaterThan(70)
    expect(deg(morning.az)).toBeLessThan(110)
    expect(deg(evening.az)).toBeGreaterThan(250)
    expect(deg(evening.az)).toBeLessThan(290)
  })

  it('sets around 16:00 in December and 21:30 in June', () => {
    expect(isNight(sunAt(berlinTime(2026, 12, 7, 15, 40)))).toBe(false)
    expect(isNight(sunAt(berlinTime(2026, 12, 7, 16, 20)))).toBe(true)
    expect(isNight(sunAt(berlinTime(2026, 6, 21, 21, 15)))).toBe(false)
    expect(isNight(sunAt(berlinTime(2026, 6, 21, 21, 55)))).toBe(true)
  })
})

describe('the clock', () => {
  it('turns Berlin wall time into the right moment, in winter and in summer', () => {
    expect(berlinTime(2026, 1, 10, 12, 0).toISOString()).toBe('2026-01-10T11:00:00.000Z')
    expect(berlinTime(2026, 7, 10, 12, 0).toISOString()).toBe('2026-07-10T10:00:00.000Z')
    expect(berlinClock(new Date('2026-07-10T20:14:03Z'))).toBe('22:14:03')
  })

  it('runs in real time, from ?at when given', () => {
    let real = 1_000_000
    const clock = createClock('?at=2026-06-21T12:00', () => real)
    expect(clock.now().toISOString()).toBe('2026-06-21T10:00:00.000Z')
    real += 5000
    expect(clock.now().toISOString()).toBe('2026-06-21T10:00:05.000Z')
    expect(clock.fast).toBe(false)
  })

  it('runs a day in twelve seconds with ?fast=2', () => {
    let real = 0
    const clock = createClock('?at=2026-06-21T00:00&fast=2', () => real)
    real = 12_000
    expect(clock.now().toISOString()).toBe('2026-06-21T22:00:00.000Z')
    expect(clock.fast).toBe(true)
  })

  it('is now without a query, and ignores what it cannot read', () => {
    const clock = createClock('?at=yesterday', () => 42)
    expect(clock.now().getTime()).toBe(42)
  })
})
