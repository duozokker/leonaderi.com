/**
 * The figure: one engraving over the whole sheet. Top of the page first: the night, then the long way back
 * through the cities to now.
 */

import type { Scene } from '../ascii/types.ts'
import { berlin, darmstadt, mainz } from './cities.ts'
import { now } from './now.ts'
import { sky } from './sky.ts'
import { bareWays, ways } from './ways.ts'

export const scenes: readonly Scene[] = [sky, ways['way-mainz'], mainz, ways['way-darmstadt'], darmstadt, ways['way-berlin'], berlin, ways['way-now'], now]

/** The scenes as the build draws their stills: the ways bare, so that their emptiness costs almost nothing. */
export const stillScenes: readonly Scene[] = scenes.map((scene) => (scene.id in bareWays ? bareWays[scene.id as keyof typeof bareWays] : scene))

export { CITY_PLATE, PLATES } from './cities.ts'
export { type FigureNode, MARK_BLOCKS, SYMBOLS, TEETH, nowClear, nowNodes, toothedRing } from './now.ts'
export { CITY_HEIGHT, ORDER, TEXT, WAY_HEIGHT } from './sheet.ts'
export { LIFE_STAMPS, PRODUCT_STAMPS } from './stamps.ts'
