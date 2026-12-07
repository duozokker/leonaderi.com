/** Small drawing helpers shared by the scenes. Everything draws black ink on white. */

export type G = CanvasRenderingContext2D

export const TAU = Math.PI * 2

/** Black at a tone between 0 (paper) and 1 (full ink). */
export const ink = (tone = 1): string => `rgba(0,0,0,${tone})`

export const PAPER = '#fff'

/** A hash of two integers, in [0, 1). */
export function hash(a: number, b = 0): number {
  let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

export function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x
}

export function smooth(a: number, b: number, x: number): number {
  const t = clamp((x - a) / (b - a), 0, 1)
  return t * t * (3 - 2 * t)
}

export function mod(a: number, n: number): number {
  return ((a % n) + n) % n
}

export function ring(g: G, x: number, y: number, r: number, width: number, tone = 1, from = 0, to = TAU): void {
  g.beginPath()
  g.arc(x, y, r, from, to)
  g.lineWidth = width
  g.strokeStyle = ink(tone)
  g.stroke()
}

export function line(g: G, x1: number, y1: number, x2: number, y2: number, width: number, tone = 1): void {
  g.beginPath()
  g.moveTo(x1, y1)
  g.lineTo(x2, y2)
  g.lineWidth = width
  g.strokeStyle = ink(tone)
  g.stroke()
}

export function disc(g: G, x: number, y: number, r: number, fill: string): void {
  g.beginPath()
  g.arc(x, y, r, 0, TAU)
  g.fillStyle = fill
  g.fill()
}
