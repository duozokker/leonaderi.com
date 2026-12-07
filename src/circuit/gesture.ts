import type { Vessel } from './logic.ts'

/** Gesture thresholds shared with the circle while the circuit is loading. */
export const MOUSE_SLOP = 8
export const TOUCH_HOLD_MS = 350

function vesselReach(radius: number, touch: boolean): number {
  return Math.max(radius, 12) + (touch ? 12 : 6)
}

export function hitVessel(nodes: readonly { x: number; y: number; r: number }[], x: number, y: number, touch: boolean): Vessel | null {
  let best: Vessel | null = null
  let bestD = Infinity
  for (let v = 0; v < Math.min(10, nodes.length); v++) {
    const n = nodes[v]
    const d = Math.hypot(x - n.x, y - n.y)
    const reach = vesselReach(n.r, touch)
    if (d <= reach && d < bestD) {
      best = v as Vessel
      bestD = d
    }
  }
  return best
}
