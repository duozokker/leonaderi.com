import { describe, expect, it } from 'vitest'
import { berlinClock, createClock } from '../src/clock.ts'

const start = Date.UTC(2026, 5, 21, 12)

describe('the Berlin clock', () => {
  it.each(['Infinity', '-Infinity', '1e500', 'NaN'])('runs in real time for fast=%s', (speed) => {
    let ms = start
    const clock = createClock('?fast=' + speed, () => ms)
    ms += 1000
    expect(clock.fast).toBe(false)
    expect(berlinClock(clock.now())).toBe('14:00:01')
  })

  it('caps an arbitrarily large finite speed', () => {
    let ms = start
    const clock = createClock('?fast=1e300', () => ms)
    ms += 1000
    expect(clock.now().getTime()).toBe(start + 24 * 3_600_000)
  })

  it('falls back to the real date when the running offset overflows', () => {
    let ms = start
    const clock = createClock('?at=2026-06-21T12:00&fast=24', () => ms)
    ms += 100_000_000_000
    expect(clock.now().getTime()).toBe(ms)
  })

  it('can show hours and minutes with motion off', () => {
    expect(berlinClock(new Date(start + 5000), false)).toBe('14:00')
  })
})
