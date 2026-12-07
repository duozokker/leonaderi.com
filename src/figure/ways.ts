/**
 * The ways between the cities: long stretches of empty paper with the trunk on them and, now and then, an
 * arm or two. The first begins under the night and carries the crown with its rays; the last ends on the top
 * of the great circle.
 */

import type { Scene } from '../ascii/types.ts'
import { drawGreatCircle } from './now.ts'
import { CHECKPOINTS, HEIGHT, type WayId, drawArms, drawCrown, drawRays, drawTrunk, openRing, sheet } from './sheet.ts'

/** A way. `bare` leaves out the arms and the rays: the build's stills are drawn so, to stay small. */
function way(id: WayId, bare = false): Scene {
  return {
    id,
    height: HEIGHT[id],
    draw(g, env) {
      const s = sheet(id, env)
      const top = s.circle.y - s.circle.r
      // Above the great circle the trunk ends on its rim.
      const end = id === 'way-now' && s.rooted && top < env.h ? top + 2 : env.h
      const pins = id === 'way-mainz' ? [0, end] : [end]
      if (!bare) {
        if (id === 'way-mainz') drawRays(g, env, s)
        for (const point of CHECKPOINTS[id]) drawArms(g, env, s, point.arms, Math.round(env.h * point.at))
      }
      drawTrunk(g, s, 0, end, id === 'way-now' ? pins : pins.slice(0, -1))
      if (id === 'way-mainz') {
        drawCrown(g, s)
        openRing(g, s, s.crownY + s.crownR * 0.9, s.crownR * 0.2)
      }
      if (id === 'way-now' && top < env.h) drawGreatCircle(g, env, s)
    },
  }
}

export const ways: Record<WayId, Scene> = {
  'way-mainz': way('way-mainz'),
  'way-darmstadt': way('way-darmstadt'),
  'way-berlin': way('way-berlin'),
  'way-now': way('way-now'),
}

/** The same ways with nothing on them but the trunk, for the stills. */
export const bareWays: Record<WayId, Scene> = {
  'way-mainz': way('way-mainz', true),
  'way-darmstadt': way('way-darmstadt', true),
  'way-berlin': way('way-berlin', true),
  'way-now': way('way-now', true),
}
