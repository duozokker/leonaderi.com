/** Gesture thresholds shared with the circle while the circuit is loading. */
export const MOUSE_SLOP = 8
export const TOUCH_HOLD_MS = 350

export function vesselReach(radius: number, touch: boolean): number {
  return Math.max(radius, 12) + (touch ? 12 : 6)
}
