/**
 * The figure: one engraving over the whole sheet, in five scenes.
 * Top of the page first: the night, then back through the cities to now.
 */

import type { Scene } from '../ascii/types.ts'
import { berlin, darmstadt, mainz } from './cities.ts'
import { now } from './now.ts'
import { sky } from './sky.ts'

export const scenes: readonly Scene[] = [sky, mainz, darmstadt, berlin, now]

export { CITY_PLATE, PLATES } from './cities.ts'
export { type FigureNode, SYMBOLS, TEETH, centreStage, nowClear, nowNodes, toothedRing } from './now.ts'
export { CITY_HEIGHT, TEXT } from './sheet.ts'
