/**
 * The marks: rough stamps of big blocks, set by hand. A block is two characters wide and one high, so a stamp
 * of eleven blocks is twenty-two characters across. Four tones: '.' paper, '-' light, '+' grey, '#' black.
 *
 * The products have theirs in the middle of the great circle (sixteen blocks); the rows of the cities have
 * theirs in the city's seal (eleven blocks, all of one weight). They are drawings after the real marks, not the
 * marks themselves: at this size only the gesture is left.
 */

import type { Env } from '../ascii/types.ts'
import { type G, clamp, ink } from './ink.ts'

export type Stamp = readonly string[]

const TONE: Record<string, number> = { '.': 0, '-': 0.36, '+': 0.64, '#': 1 }

/** The nine products, by symbol. */
export const PRODUCT_STAMPS: Record<string, Stamp> = {
  Sb: [
    '................',
    '..##########....',
    '.###########-...',
    '.###########--..',
    '.###########---.',
    '.##############.',
    '.##############.',
    '.####..###..###.',
    '.####..###..###.',
    '.####..###..###.',
    '.####..###..###.',
    '.##############.',
    '.##############.',
    '.##############.',
    '..############..',
    '................',
  ],
  Ar: [
    '................',
    '.......-+.......',
    '......--+#......',
    '......--+#...++.',
    '.....--++##.+++.',
    '.....--+.##++++.',
    '...++++++++#++..',
    '..+++-+...###...',
    '.+++--+...+##...',
    '.++.-++++++##...',
    '..+++++++..###..',
    '...--+.....+##..',
    '...-++......###.',
    '..--++......+##.',
    '..-++........###',
    '................',
  ],
  A2: [
    '................',
    '................',
    '................',
    '...###....####..',
    '..#####..######.',
    '.##...##.##..##.',
    '.##...##.....##.',
    '.##...##....###.',
    '.#######...###..',
    '.#######..###...',
    '.##...##.###....',
    '.##...##.######.',
    '.##...##.######.',
    '................',
    '................',
    '................',
  ],
  Md: [
    '................',
    '.....--####.....',
    '...---....###...',
    '..--........##..',
    '..-..........##.',
    '.-............#.',
    '.#............##',
    '.#...##.##.#..##',
    '.#...##.##.#..##',
    '.#............##',
    '.##...........#.',
    '..#..........##.',
    '..##........##..',
    '...###....###...',
    '.....######.....',
    '................',
  ],
  Tr: [
    '................',
    '.........#......',
    '........##..#...',
    '.......#.#.###..',
    '--....#..#.###..',
    '..---#...#####..',
    '....###########.',
    '.....#########..',
    '+-+-+-+-+-+-+-+-',
    '-+-#-+-+-##-+-+-',
    '+-+-+##+-+-+-+#+',
    '-##-+-+-+-##+-+-',
    '+-+-+-#+-+-+-+-+',
    '-+-+-+-+-+-+-+-.',
    '................',
    '................',
  ],
  Pb: [
    '................',
    '...+##+.........',
    '..+####+........',
    '..##++##........',
    '.+#+..+#+.......',
    '.##....##.......',
    '.#+....+#+......',
    '+#......##......',
    '#+......+#+.....',
    '#........##.....',
    '.........+#+..+#',
    '..........##.+#+',
    '..........+###+.',
    '...........+#+..',
    '................',
    '................',
  ],
  Ba: [
    '................',
    '................',
    '................',
    '................',
    '.....######.....',
    '...###.#..###...',
    '..##.#.#..#.##..',
    '.##..#.#..#..##.',
    '##...#.#..#...##',
    '################',
    '################',
    '................',
    '................',
    '................',
    '................',
    '................',
  ],
  Ks: [
    '................',
    '.++++++++++++++.',
    '.++++++++++++++.',
    '.++++..+++..+++.',
    '.++++..++..++++.',
    '.++++..+..+++++.',
    '.++++....++++++.',
    '.++++...+++++++.',
    '.++++....++++++.',
    '.++++..+..+++++.',
    '.++++..++..++++.',
    '.++++..+++..+++.',
    '.++++++++++++++.',
    '.++++++++++++++.',
    '................',
    '................',
  ],
  Sv: [
    '..############..',
    '.##############.',
    '################',
    '####......######',
    '####.####..#####',
    '####.#####.#####',
    '####.######.####',
    '####.##..##.####',
    '####.#.##.#.####',
    '####.##..##.####',
    '####.######.####',
    '####.######.####',
    '####........####',
    '################',
    '.##############.',
    '..############..',
  ],
}

/** The rows of the cities, by the key of the row (data-symbol in the page). Eleven blocks, all of them black. */
export const LIFE_STAMPS: Record<string, Stamp> = {
  /** A classic iPod: the screen, the wheel. */
  ipod: [
    '.#########.',
    '.#.......#.',
    '.#.#####.#.',
    '.#.#####.#.',
    '.#.......#.',
    '.#..###..#.',
    '.#.#...#.#.',
    '.#.#...#.#.',
    '.#..###..#.',
    '.#.......#.',
    '.#########.',
  ],
  discord: [
    '...........',
    '..##...##..',
    '.#########.',
    '.#########.',
    '###########',
    '##..###..##',
    '##..###..##',
    '###########',
    '.###...###.',
    '..#.....#..',
    '...........',
  ],
  /** The Bitcoin sign. */
  wallet: [
    '....#.#....',
    '.########..',
    '..##...###.',
    '..##....##.',
    '..##...###.',
    '..#######..',
    '..##....##.',
    '..##....##.',
    '..##....##.',
    '.#########.',
    '....#.#....',
  ],
  /** A flask, half full. */
  jufo: [
    '...#####...',
    '....#.#....',
    '....#.#....',
    '....#.#....',
    '...#...#...',
    '...#...#...',
    '..#.....#..',
    '..#######..',
    '.#########.',
    '###########',
    '###########',
  ],
  /** The head of Athene, helmeted, in profile: the crest, the brow, the nose. */
  tuda: [
    '...#####...',
    '.###...#...',
    '##..####...',
    '#..######..',
    '#.#######..',
    '#.#########',
    '..########.',
    '..#######..',
    '..######...',
    '...#####...',
    '....###....',
  ],
  tiktok: [
    '.....##....',
    '.....##....',
    '.....###...',
    '.....#####.',
    '.....##.###',
    '.....##....',
    '..#####....',
    '.###.##....',
    '.##..##....',
    '.######....',
    '..####.....',
  ],
  /** A binary tree. */
  tutor: [
    '....###....',
    '....###....',
    '...#...#...',
    '..#.....#..',
    '.###...###.',
    '.###...###.',
    '.#.#...#.#.',
    '.#.#...#.#.',
    '.#.#...#.#.',
    '##.##.##.##',
    '##.##.##.##',
  ],
  heraeus: [
    '...........',
    '.###...###.',
    '.###...###.',
    '.###...###.',
    '.#########.',
    '.#########.',
    '.#########.',
    '.###...###.',
    '.###...###.',
    '.###...###.',
    '...........',
  ],
  /** Two cards, one over the other. */
  flashgen: [
    '...........',
    '########...',
    '#......#...',
    '#..#######.',
    '#..#.....##',
    '#..#......#',
    '#..#......#',
    '####......#',
    '...#......#',
    '...########',
    '...........',
  ],
  tuberlin: [
    '...........',
    '#####.##.##',
    '#####.##.##',
    '..##..##.##',
    '..##..##.##',
    '..##..##.##',
    '.##...##.##',
    '.##...##.##',
    '.##...#####',
    '.##....###.',
    '...........',
  ],
  /** The A of Artesiana, as in its product mark. */
  artesiana: [
    '.....##....',
    '....###....',
    '....####...',
    '...##.##...',
    '...##.###..',
    '..##...##..',
    '..########.',
    '.#########.',
    '.##.....###',
    '##.......##',
    '##.......##',
  ],
  /** The sheet of Sachbearbeiter, as in its product mark. */
  sachbearbeiter: [
    '...........',
    '.#######...',
    '.########..',
    '.#########.',
    '.#########.',
    '.##.###.##.',
    '.##.###.##.',
    '.##.###.##.',
    '.#########.',
    '.#########.',
    '...........',
  ],
}

/** The side of a block in pixels: two characters wide, one high. */
export const blockOf = (env: Env): number => env.cell * 2

/** The square a stamp is set into, centred on (cx, cy) and laid on the grid of the characters. */
export function stampSquare(env: Env, stamp: Stamp, cx: number, cy: number): { x: number; y: number; side: number } {
  const block = blockOf(env)
  const side = stamp.length * block
  return { x: Math.round((cx - side / 2) / block) * block, y: Math.round((cy - side / 2) / block) * block, side }
}

/** Sets a stamp, block by block. `level` is how far it has surfaced (0 to 1). */
export function drawStamp(g: G, env: Env, stamp: Stamp, cx: number, cy: number, level = 1): void {
  if (level <= 0) return
  const block = blockOf(env)
  const at = stampSquare(env, stamp, cx, cy)
  g.save()
  // Multiplied, not set: the renderer draws the whole scene once more, pale, as its shadow.
  g.globalAlpha *= level
  stamp.forEach((row, r) => {
    for (let c = 0; c < row.length; c++) {
      const tone = TONE[row[c]] ?? 0
      if (tone === 0) continue
      g.fillStyle = ink(tone)
      g.fillRect(at.x + c * block, at.y + r * block, block, block)
    }
  })
  g.restore()
}

/** Seconds a mark takes to surface, and to sink again. */
const RISE = 0.2
const SINK = 0.14

/**
 * Something that surfaces when it is asked for and sinks when it is not: which one is on show, how far it has
 * surfaced (0 to 1), and whether it is still on its way. Without motion it is there at once, or gone at once.
 */
export type Surface = {
  readonly shown: string | null
  readonly level: number
  readonly busy: boolean
  /** Moves towards `want`. Safe to call more than once for the same moment. */
  settle(env: Env, want: string | null): void
  reset(): void
}

export function createSurface(): Surface {
  const state = { shown: null as string | null, level: 0, at: 0, busy: false }
  return {
    get shown() {
      return state.shown
    },
    get level() {
      return state.level
    },
    get busy() {
      return state.busy
    },
    settle(env, want) {
      if (env.still) {
        state.shown = want
        state.level = want ? 1 : 0
        state.busy = false
        return
      }
      const dt = state.busy ? clamp(env.t - state.at, 0, 0.1) : 0
      state.at = env.t
      if (state.shown === want && want !== null) state.level = Math.min(1, state.level + dt / RISE)
      else {
        // Another mark, or none: the one on show sinks first.
        state.level = Math.max(0, state.level - dt / SINK)
        if (state.level === 0) state.shown = want
      }
      state.busy = state.shown !== want || (want !== null && state.level < 1)
    },
    reset() {
      state.shown = null
      state.level = 0
      state.at = 0
      state.busy = false
    },
  }
}
