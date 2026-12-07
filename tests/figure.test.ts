import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { injectScenes, pieces, unrounded } from '../build/scenes-plugin.ts'
import type { SceneStill, Still } from '../build/stills.ts'
import { cssLength, type Viewport } from '../src/ascii/length.ts'
import { cellOf, drawTone, gridOf, toRows, type Surface } from '../src/ascii/render.ts'
import type { Env, Label, Scene } from '../src/ascii/types.ts'
import { createCircuit, type CircuitLayer } from '../src/circuit/layer.ts'
import { ROWS, resetAsked, resetBell, setBellPlayer } from '../src/figure/cities.ts'
import {
  CITY_HEIGHT,
  CITY_PLATE,
  LIFE_STAMPS,
  MARK_BLOCKS,
  ORDER,
  PLATES,
  PRODUCT_STAMPS,
  SYMBOLS,
  TEETH,
  TEXT,
  WAY_HEIGHT,
  nowClear,
  nowNodes,
  scenes,
  stillScenes,
  toothedRing,
} from '../src/figure/index.ts'
import { resetMark, resetRing, useCircuit } from '../src/figure/now.ts'
import { COLUMN, PLAQUE, STRIP, STRIP_ROWS, STRIP_SLOT, pictureTop, plaqueRect, sheet, stripType, tabletRect } from '../src/figure/sheet.ts'
import { moonPhase, resetSky } from '../src/figure/sky.ts'
import { fitsTablet } from '../src/fit.ts'
import { SKY_WORDS } from '../src/figure/words.ts'

const root = resolve(import.meta.dirname, '..')
const WIDE: Viewport = { w: 1440, h: 900 }
const NARROW: Viewport = { w: 390, h: 844 }
/** A summer afternoon in Berlin: the sun stands in the south-west. */
const DATE = new Date('2026-06-21T12:00:00Z')
const SUN = { el: 0.95, az: 3.6 }

function surface(): Surface {
  const canvas = createCanvas(1, 1)
  return { canvas, g: canvas.getContext('2d') as unknown as CanvasRenderingContext2D }
}

const plates: Record<string, CanvasImageSource | undefined> = {}

/** The environments of all the scenes for a window, laid out the way the page lays them out on wide windows. */
function envs(view: Viewport, narrow: boolean, over: Partial<Env> = {}): Env[] {
  const heights = scenes.map((scene) => Math.round(cssLength(narrow ? scene.height.narrow : scene.height.wide, view)))
  const pageHeight = heights.reduce((a, b) => a + b, 0)
  let pageTop = 0
  return scenes.map((scene, i) => {
    const env: Env = {
      w: view.w,
      h: heights[i],
      cell: cellOf(scene),
      narrow,
      pageTop,
      pageHeight,
      date: DATE,
      second: Math.floor(DATE.getTime() / 1000),
      t: 0,
      sun: SUN,
      night: false,
      pointer: null,
      highlight: null,
      plates,
      still: true,
      ...over,
    }
    pageTop += heights[i]
    return env
  })
}

const envOf = (id: string, view = WIDE, narrow = false, over: Partial<Env> = {}): Env => envs(view, narrow, over)[scenes.findIndex((s) => s.id === id)]
const sceneOf = (id: string): Scene => scenes.find((s) => s.id === id) as Scene

function render(scene: Scene, env: Env, s = surface()): string[] {
  return toRows(scene, env, drawTone(scene, env, s)).slice()
}

beforeAll(async () => {
  for (const name of new Set(scenes.flatMap((scene) => scene.plates ?? []))) {
    plates[name] = (await loadImage(resolve(root, 'public/plates', `${name}.png`))) as unknown as CanvasImageSource
  }
})

beforeEach(() => {
  resetRing()
  resetSky()
  resetBell()
  resetMark()
  resetAsked()
  useCircuit(null)
})

const WAYS = ['way-mainz', 'way-darmstadt', 'way-berlin', 'way-now']
const isWay = (id: string): boolean => WAYS.includes(id)
const inkOf = (rows: readonly string[]): number => rows.join('').replace(/ /g, '').length

/**
 * The characters of a frame `cols` wide and `rows` high: what the figure's tablet comes out as (drawTablet in
 * src/figure/cities.ts), a bold rule with a step at each corner and a fine rule inside it.
 */
function frameText(cols: number, rows: number): string {
  const grid = Array.from({ length: rows }, () => Array<string>(cols).fill(' '))
  const cells = (c: number, r: number, across: number, down: number, ch: string): void => {
    for (let y = r; y < r + down; y++) for (let x = c; x < c + across; x++) if (grid[y]?.[x] !== undefined) grid[y][x] = ch
  }
  for (const r of [0, rows - 1]) cells(4, r, cols - 8, 1, '@')
  for (const c of [0, cols - 2]) cells(c, 2, 2, rows - 4, '@')
  for (const r of [1, rows - 2]) for (const c of [2, cols - 4]) cells(c, r, 2, 1, '@')
  for (const r of [1, rows - 2]) cells(6, r, cols - 12, 1, '-')
  for (const c of [3, cols - 4]) cells(c, 3, 1, rows - 6, ':')
  for (const r of [2, rows - 3]) for (const c of [4, cols - 6]) cells(c, r, 2, 1, '-')
  return grid.map((line) => line.join('')).join('\n')
}

describe('the nine scenes', () => {
  it('come in the order of the page, top first: the night, then a long way before every place', () => {
    expect(scenes.map((s) => s.id)).toEqual(['sky', 'way-mainz', 'mainz', 'way-darmstadt', 'darmstadt', 'way-berlin', 'berlin', 'way-now', 'now'])
    expect(scenes.map((s) => s.id)).toEqual([...ORDER])
    expect(stillScenes.map((s) => s.id)).toEqual([...ORDER])
  })

  it('give heights that are CSS lengths the build can read', () => {
    for (const scene of scenes) {
      for (const [text, view] of [[scene.height.wide, WIDE], [scene.height.narrow, NARROW]] as const) {
        const px = cssLength(text, view)
        expect(Number.isFinite(px), `${scene.id}: ${text}`).toBe(true)
        expect(px).toBeGreaterThan(300)
        expect(px).toBeLessThan(3000)
      }
    }
  })

  it('make every way longer than a laptop window, and leave the cities their size', () => {
    for (const id of WAYS) {
      expect(cssLength(sceneOf(id).height.wide, WIDE)).toBe(WAY_HEIGHT)
      expect(WAY_HEIGHT).toBeGreaterThan(900 * 2)
      // on a phone a way is a little less than a window, so an arm or the next city is nearly always in sight
      const narrow = cssLength(sceneOf(id).height.narrow, NARROW)
      expect(narrow).toBe(STRIP.way)
      expect(narrow).toBeGreaterThan(NARROW.h * 0.75)
      expect(narrow).toBeLessThan(NARROW.h)
    }
    for (const id of ['mainz', 'darmstadt', 'berlin'] as const) expect(cssLength(sceneOf(id).height.wide, WIDE)).toBe(CITY_HEIGHT[id])
    // the bottom block is one window
    expect(cssLength(sceneOf('now').height.wide, WIDE)).toBe(900)
  })

  it('only the sky is dark and only the sky sets larger characters', () => {
    expect(scenes.filter((s) => s.dark).map((s) => s.id)).toEqual(['sky'])
    expect(scenes.map((s) => cellOf(s))).toEqual([5, 3, 3, 3, 3, 3, 3, 3, 3])
  })

  it('name plates that exist, at the size the drawing counts on, each under 120 KB', async () => {
    const names = new Set(scenes.flatMap((scene) => scene.plates ?? []))
    // the marks are set by hand in the code (src/figure/stamps.ts): no plate for them
    expect([...names].sort()).toEqual([...Object.values(CITY_PLATE), 'rocket'].sort())
    for (const name of names) {
      const file = resolve(root, 'public/plates', `${name}.png`)
      expect(existsSync(file), file).toBe(true)
      expect(statSync(file).size).toBeLessThan(120_000)
      const image = await loadImage(file)
      const size = name in PLATES ? PLATES[name as keyof typeof PLATES] : { w: 72, h: 391 }
      expect([image.width, image.height], name).toEqual([size.w, size.h])
    }
    // and nothing lies about that no scene asks for
    const files = readdirSync(resolve(root, 'public/plates')).filter((f) => f.endsWith('.png')).map((f) => f.slice(0, -4))
    expect(files.sort()).toEqual([...names].sort())
  })
})

describe('drawing', () => {
  for (const [label, view, narrow] of [['wide', WIDE, false], ['narrow', NARROW, true]] as const) {
    it(`is the same every time for the same moment (${label})`, () => {
      const all = envs(view, narrow)
      scenes.forEach((scene, i) => {
        const first = render(scene, all[i])
        // another surface, another call: nothing may depend on what was drawn before
        const second = render(scene, all[i])
        expect(second, scene.id).toEqual(first)
        expect(scene.labels?.(all[i]) ?? []).toEqual(scene.labels?.(all[i]) ?? [])
        const { cols, rows } = gridOf(all[i].w, all[i].h, all[i].cell)
        expect(first.length).toBe(rows)
        expect(first.every((row) => row.length === cols && /^[\x20-\x7E]*$/.test(row))).toBe(true)
        // every scene shows something, and none is a grey wall; a way is almost all paper
        const inked = inkOf(first) / (cols * rows)
        expect(inked, scene.id).toBeGreaterThan(isWay(scene.id) ? 0.002 : 0.01)
        // (the most is the Körnerpark on a phone: the house's light facade fills the width of the window)
        // (and of the ways the first on a phone: the crown's rays take the upper part of a short way)
        expect(inked, scene.id).toBeLessThan(isWay(scene.id) ? 0.16 : 0.5)
      })
    })
  }

  it('works before the plates have arrived', () => {
    const all = envs(WIDE, false, { plates: {} })
    scenes.forEach((scene, i) => expect(() => render(scene, all[i]), scene.id).not.toThrow())
  })

  it('draws at night, with a pointer and with a highlighted product', () => {
    for (const [i, scene] of scenes.entries()) {
      const env = envs(WIDE, false, { night: true, sun: { el: -0.4, az: 0.2 }, pointer: { x: 700, y: 300 }, highlight: 'Tr' })[i]
      expect(() => render(scene, env)).not.toThrow()
    }
  })

  it('stands still under the pointer: nothing on the sheet follows it', () => {
    for (const still of [true, false]) {
      const bare = envs(WIDE, false, { still, t: 40 })
      const pointed = envs(WIDE, false, { still, t: 40, pointer: { x: 700, y: 300 } })
      scenes.forEach((scene, i) => {
        scene.step?.(bare[i])
        const a = render(scene, bare[i])
        scene.step?.(pointed[i])
        expect(render(scene, pointed[i]), scene.id).toEqual(a)
      })
    }
  })

  it('moves by itself only in the sky, in the river under the cathedral and in the teeth of the ring', () => {
    const moving: string[] = []
    const a = envs(WIDE, false, { still: false, t: 40 })
    const b = envs(WIDE, false, { still: false, t: 47.3 })
    scenes.forEach((scene, i) => {
      scene.step?.(a[i])
      const first = render(scene, a[i])
      scene.step?.(b[i])
      if (render(scene, b[i]).join('') !== first.join('')) moving.push(scene.id)
    })
    expect(moving).toEqual(['sky', 'mainz'])
    const now = sceneOf('now')
    expect(render(now, { ...envOf('now'), second: envOf('now').second + 1 })).not.toEqual(render(now, envOf('now')))
  })

  it('takes a gesture nowhere but on the cathedral (a click) and in the great circle', () => {
    expect(scenes.filter((s) => s.input).map((s) => s.id)).toEqual(['mainz', 'now'])
    for (const file of readdirSync(resolve(root, 'src/figure'))) {
      expect(readFileSync(resolve(root, 'src/figure', file), 'utf8'), file).not.toMatch(/env\.wave/)
    }
  })

  it('moves the gnomon with the sun but leaves the rest of the circle alone', () => {
    const scene = sceneOf('now')
    const a = render(scene, envOf('now', WIDE, false, { sun: { el: 0.3, az: 1.8 } }))
    const b = render(scene, envOf('now', WIDE, false, { sun: { el: 0.3, az: 4.4 } }))
    const changed = a.filter((row, i) => row !== b[i]).length
    expect(changed).toBeGreaterThan(0)
    expect(changed).toBeLessThan(a.length)
  })

  it('keeps the room for the text empty on wide windows, as tall as the text is without scripts', () => {
    // measured on the page with every second line showing
    const bare = { mainz: 576, darmstadt: 728, berlin: 376 }
    for (const view of [WIDE, { w: 1280, h: 720 }, { w: 1920, h: 1080 }, { w: 2560, h: 1440 }]) {
      for (const id of ['mainz', 'darmstadt', 'berlin'] as const) {
        expect(TEXT.tall[id]).toBeGreaterThanOrEqual(bare[id])
        const env = envOf(id, view)
        const rows = render(sceneOf(id), env)
        const left = id === 'darmstadt'
        const top = Math.round(env.h * TEXT.at)
        const x0 = left ? 0 : env.w - TEXT.wide
        let ink = 0
        let close = 0
        // the column of the text itself, and 24 pixels of air on the side of the trunk
        const c0 = left ? 0 : env.w - COLUMN.edge - COLUMN.wide - 24
        for (let r = Math.ceil(top / 6); r < Math.floor((top + TEXT.tall[id]) / 6); r++) {
          ink += rows[r].slice(Math.ceil(x0 / 3), Math.floor((x0 + TEXT.wide) / 3)).replace(/ /g, '').length
          close += rows[r].slice(Math.ceil(c0 / 3), Math.floor((c0 + COLUMN.edge + COLUMN.wide + 24) / 3)).replace(/ /g, '').length
        }
        expect(close, `${id} at ${view.w}`).toBe(0)
        // On the narrowest wide window the seal, grown to hold a mark, stands with its rim six pixels inside
        // the wider margin kept beside the text. Nothing else does, at any width.
        expect(ink, `${id} at ${view.w}`).toBeLessThanOrEqual(view.w === 1280 && id === 'mainz' ? 8 : 0)
      }
    }
  })

  it('lets nothing but the rim run behind the text of the last scene', () => {
    const env = envOf('now')
    const rows = render(sceneOf('now'), env)
    const top = env.h - TEXT.now.tall
    let any = 0
    for (let r = Math.ceil(top / 6); r < rows.length; r++) any += rows[r].slice(0, Math.floor(TEXT.now.wide / 3)).replace(/ /g, '').length
    expect(any).toBeGreaterThan(0)
    // no vessel and nothing from inside the circle: only the rim and its teeth pass under the words
    const c = sheet('now', env).circle
    for (const node of nowNodes(env).slice(1)) expect(node.x - node.r >= TEXT.now.wide - 1 || node.y + node.r <= top).toBe(true)
    let far = 0
    for (let r = Math.ceil(top / 6); r < rows.length; r++) {
      for (let col = 0; col < Math.floor(TEXT.now.wide / 3); col++) {
        if (rows[r][col] !== ' ' && Math.hypot(col * 3 + 1.5 - c.x, r * 6 + 3 - c.y) < c.r * 0.8) far++
      }
    }
    expect(far).toBe(0)
  })
})

describe('the sheet', () => {
  it('has one axis, and every scene finds the crown and the great circle in the same place', () => {
    const all = envs(WIDE, false)
    const sheets = scenes.map((scene, i) => sheet(scene.id as 'sky', all[i]))
    const last = sheets.length - 1
    expect(new Set(sheets.map((s) => s.axis)).size).toBe(1)
    sheets.forEach((s, i) => {
      // in page coordinates: the crown sits where the night ends
      expect(s.crownY + all[i].pageTop).toBe(all[1].pageTop)
      expect(s.circle.y + all[i].pageTop).toBeCloseTo(sheets[last].circle.y + all[last].pageTop, 6)
      expect(s.circle.r).toBeCloseTo(sheets[last].circle.r, 6)
    })
    // too large for its box: the top of the rim rises into the way above
    expect(sheets[last].circle.y - sheets[last].circle.r).toBeLessThan(0)
    expect(sheets[last].rooted).toBe(true)
    // Leo's window: the block he calls perfect
    expect(sheets[last].circle.r).toBeCloseTo(878 / 1.72, 6)
  })

  it('keeps the great circle on the trunk from 1280 pixels up, and lets it grow with a large window', () => {
    const radius = (view: Viewport): number => sheet('now', envOf('now', view)).circle.r
    for (const view of [{ w: 1280, h: 720 }, { w: 1280, h: 900 }, { w: 1440, h: 900 }, { w: 1512, h: 982 }, { w: 1728, h: 1117 }, { w: 1920, h: 1080 }, { w: 2200, h: 1240 }, { w: 2560, h: 1440 }]) {
      const s = sheet('now', envOf('now', view))
      expect(s.rooted, `${view.w}x${view.h}`).toBe(true)
      expect(s.circle.x + s.circle.r).toBeLessThan(view.w)
    }
    expect(radius({ w: 1920, h: 1080 })).toBeGreaterThan(radius(WIDE))
    expect(radius({ w: 2560, h: 1440 })).toBeGreaterThan(radius({ w: 1920, h: 1080 }))
  })

  it('keeps the vessels clear of the text at every wide width', () => {
    for (const view of [{ w: 1180, h: 900 }, { w: 1280, h: 720 }, { w: 1440, h: 900 }, { w: 1728, h: 1117 }, { w: 2200, h: 1240 }, { w: 2560, h: 1440 }]) {
      const env = envOf('now', view)
      for (const node of nowNodes(env).slice(1)) {
        const beside = node.x - node.r >= TEXT.now.wide - 1
        const above = node.y + node.r <= env.h - TEXT.now.tall
        expect(beside || above, `${view.w}: ${node.symbol}`).toBe(true)
        expect(node.x + node.r).toBeLessThanOrEqual(view.w)
      }
    }
  })

  it('fits the rim and every vessel at widths from 320 to 2560', () => {
    for (let w = 320; w <= 2560; w++) {
      const env = envOf('now', { w, h: 900 }, w < 700)
      const { x, r } = sheet('now', env).circle
      const outer = r + Math.max(5, r * 0.021) / 2
      expect(x - outer, `left rim at ${w}`).toBeGreaterThanOrEqual(0)
      expect(x + outer, `right rim at ${w}`).toBeLessThanOrEqual(w)
      for (const n of nowNodes(env).slice(1)) {
        expect(n.x - n.r, `${n.symbol} at ${w}`).toBeGreaterThan(0)
        expect(n.x + n.r, `${n.symbol} at ${w}`).toBeLessThan(w)
      }
    }
  })

  it('draws a way as trunk and a few arms, and its still as the bare trunk', () => {
    const all = envs(WIDE, false)
    for (const id of ['way-darmstadt', 'way-berlin']) {
      const i = scenes.findIndex((s) => s.id === id)
      const live = render(scenes[i], all[i])
      const bare = render(stillScenes[i], all[i])
      expect(inkOf(bare)).toBeGreaterThan(0)
      expect(inkOf(bare)).toBeLessThan(inkOf(live))
      // the trunk runs through every row, and outside it the bare way is paper
      const axis = Math.round(sheet(id as 'way-berlin', all[i]).axis / 3)
      for (const row of bare) {
        expect(row.slice(axis - 8, axis + 8).trim()).not.toBe('')
        expect(row.slice(0, axis - 8).trim() + row.slice(axis + 8).trim()).toBe('')
      }
    }
  })
})

describe('the great circle', () => {
  it('gives the circuit its ten points: the centre first, then nine clockwise from the top', () => {
    for (const [view, narrow] of [[WIDE, false], [NARROW, true]] as const) {
      const env = envOf('now', view, narrow)
      const nodes = nowNodes(env)
      expect(nodes.map((n) => n.symbol)).toEqual([null, 'Sb', 'Ar', 'A2', 'Md', 'Tr', 'Pb', 'Ba', 'Ks', 'Sv'])
      expect([...SYMBOLS]).toEqual(nodes.slice(1).map((n) => n.symbol))
      const [centre, ...ring] = nodes
      const orbit = Math.hypot(ring[0].x - centre.x, ring[0].y - centre.y)
      ring.forEach((n, i) => {
        const angle = (i * 40 * Math.PI) / 180
        expect(n.x).toBeCloseTo(centre.x + Math.sin(angle) * orbit, 6)
        expect(n.y).toBeCloseTo(centre.y - Math.cos(angle) * orbit, 6)
        // a clear core for the label
        expect(n.r).toBeGreaterThanOrEqual(13)
        expect(n.x - n.r).toBeGreaterThan(0)
        expect(n.x + n.r).toBeLessThan(env.w)
      })
    }
  })

  it('stamps the mark of a pointed product in its middle, 32 characters across', () => {
    const scene = sceneOf('now')
    const env = envOf('now')
    const clear = nowClear(env)
    const [centre] = nowNodes(env)
    expect([clear.x, clear.y]).toEqual([centre.x, centre.y])
    const side = MARK_BLOCKS * env.cell * 2
    expect(side / env.cell).toBeGreaterThanOrEqual(24)
    expect(side / env.cell).toBeLessThanOrEqual(32)
    expect(Math.hypot(side, side) / 2 + 12).toBeLessThan(clear.r)
    const plain = render(scene, env)
    const seen = new Set<string>()
    for (const symbol of SYMBOLS) {
      const marked = render(scene, { ...env, highlight: symbol })
      let inside = 0
      marked.forEach((row, r) => {
        for (let col = 0; col < row.length; col++) {
          if (row[col] === plain[r][col]) continue
          const x = col * 3 + 1.5
          const y = r * 6 + 3
          // the mark in the middle (elsewhere: the pointed vessel, and its triangle a little darker)
          if (Math.abs(x - clear.x) <= side / 2 + 12 && Math.abs(y - clear.y) <= side / 2 + 12) inside++
        }
      })
      expect(inside, symbol).toBeGreaterThan(20)
      const top = Math.floor((clear.y - side / 2 - 12) / 6)
      seen.add(marked.slice(top, top + MARK_BLOCKS + 4).map((row) => row.slice(Math.floor((clear.x - side / 2 - 12) / 3), Math.ceil((clear.x + side / 2 + 12) / 3))).join('\n'))
    }
    // nine different marks, and with no row pointed at the middle is as it was
    expect(seen.size).toBe(9)
    expect(render(scene, env)).toEqual(plain)
    // a key that is no product leaves the middle alone
    expect(render(scene, { ...env, highlight: 'tiktok' })).toEqual(plain)
  })

  it('lets a mark surface in a fifth of a second, and at once when motion is off', () => {
    const scene = sceneOf('now') as Scene & { fps: number }
    const still = envOf('now', WIDE, false, { highlight: 'Sb' })
    scene.step?.(still)
    expect(scene.fps).toBe(0)
    const full = render(scene, still)
    resetMark()
    const moving = (t: number, highlight: string | null = 'Sb'): Env => envOf('now', WIDE, false, { still: false, t, highlight })
    scene.step?.(moving(10))
    expect(scene.fps).toBe(30)
    expect(render(scene, moving(10))).not.toEqual(full)
    for (const t of [10.05, 10.1, 10.15, 10.2, 10.25]) scene.step?.(moving(t))
    expect(scene.fps).toBe(0)
    expect(render(scene, moving(10.25))).toEqual(full)
    // and it sinks again when the row is left
    scene.step?.(moving(11, null))
    expect(scene.fps).toBe(30)
    for (const t of [11.05, 11.1, 11.15, 11.2]) scene.step?.(moving(t, null))
    expect(scene.fps).toBe(0)
    expect(render(scene, moving(11.2, null))).toEqual(render(scene, envOf('now')))
  })

  it('carries LEONADR in its sixty teeth, and four marks', () => {
    expect(TEETH.length).toBe(60)
    expect(TEETH.every((bit) => bit === 0 || bit === 1)).toBe(true)
    const letters = Array.from({ length: 7 }, (_, i) => String.fromCharCode(parseInt(TEETH.slice(i * 8, i * 8 + 8).join(''), 2))).join('')
    expect(letters).toBe('LEONADR')
    expect(TEETH.slice(56)).toEqual([1, 1, 0, 1])
  })

  it('steps one tooth a second', () => {
    const scene = sceneOf('now')
    const env = envOf('now')
    const a = render(scene, env)
    const b = render(scene, { ...env, second: env.second + 1 })
    const back = render(scene, { ...env, second: env.second + 60 })
    expect(b).not.toEqual(a)
    expect(back).toEqual(a)
    expect(toothedRing.position(env.second + 1)).toBe((toothedRing.position(env.second) + 1) % 60)
  })

  it('can be dragged by its rim: a call for every tooth and a stone sound, then it runs the other way', () => {
    const scene = sceneOf('now')
    const env = envOf('now')
    const c = sheet('now', env).circle
    const at = (degrees: number): { x: number; y: number } => {
      const a = (degrees * Math.PI) / 180
      return { x: c.x + Math.cos(a) * (c.r - 10), y: c.y + Math.sin(a) * (c.r - 10) }
    }
    const cranks: number[] = []
    toothedRing.onCrank = (step) => cranks.push(step)
    const before = toothedRing.position(env.second)
    // inside the circle nothing can be dragged, and a pointer that only passes is not ours
    expect(scene.input?.({ type: 'down', ...{ x: c.x + 60, y: c.y + 60 } }, env)).toBe(false)
    expect(scene.input?.({ type: 'move', ...at(20) }, env)).toBe(false)
    expect(scene.input?.({ type: 'up', ...at(20) }, env)).toBe(false)
    expect(scene.input?.({ type: 'down', ...at(20) }, env)).toBe(true)
    expect(toothedRing.dragging).toBe(true)
    // three teeth clockwise, in small moves
    for (const degrees of [23, 29, 35, 38.2]) expect(scene.input?.({ type: 'move', ...at(degrees) }, env)).toBe(true)
    expect(cranks).toEqual([1, 1, 1])
    expect(toothedRing.position(env.second)).toBe((before + 3) % 60)
    expect(scene.step?.(env)).toEqual(['stone'])
    expect(scene.input?.({ type: 'up', ...at(38.2) }, env)).toBe(true)
    expect(scene.step?.(env) ?? []).toEqual([])
    expect(toothedRing.direction).toBe(-1)
    // no jump on letting go, and from now on backwards
    expect(toothedRing.position(env.second)).toBe((before + 3) % 60)
    expect(toothedRing.position(env.second + 2)).toBe((before + 1) % 60)
  })

  it('keeps its direction when the browser takes the gesture away', () => {
    const scene = sceneOf('now')
    const env = envOf('now')
    const c = sheet('now', env).circle
    const at = (degrees: number): { x: number; y: number } => ({ x: c.x + Math.cos((degrees * Math.PI) / 180) * (c.r - 10), y: c.y + Math.sin((degrees * Math.PI) / 180) * (c.r - 10) })
    scene.input?.({ type: 'down', ...at(20) }, env)
    scene.input?.({ type: 'move', ...at(33) }, env)
    scene.input?.({ type: 'cancel', ...at(33) }, env)
    expect(toothedRing.dragging).toBe(false)
    expect(toothedRing.direction).toBe(1)
  })

  it('does not take a press where the text lies over the rim', () => {
    const scene = sceneOf('now')
    const env = envOf('now')
    const c = sheet('now', env).circle
    // the left end of the rim, behind the text
    expect(scene.input?.({ type: 'down', x: c.x - c.r + 10, y: c.y + 40 }, env)).toBe(false)
  })

  it('can be taken off the clock and stepped by hand, for the circuit', () => {
    const env = envOf('now')
    sceneOf('now').step?.(env)
    const before = toothedRing.position(env.second)
    toothedRing.hold()
    expect(toothedRing.held).toBe(true)
    expect(toothedRing.position(env.second + 5)).toBe(before)
    toothedRing.advance()
    toothedRing.advance(2)
    expect(toothedRing.position(env.second + 5)).toBe((before + 3) % 60)
    sceneOf('now').step?.({ ...env, second: env.second + 5 })
    toothedRing.release()
    expect(toothedRing.position(env.second + 5)).toBe((before + 3) % 60)
    expect(toothedRing.position(env.second + 6)).toBe((before + 4) % 60)
  })
})

describe('the hidden circuit in the great circle', () => {
  type Fake = CircuitLayer & { awake: boolean; ticks: number; dragging: boolean; cranks: number[]; stepped: { pointer: Env['pointer']; nodes: number }[]; drawn: number; takes: boolean }
  const fake = (): Fake => {
    const f = {
      awake: false,
      ticks: 0,
      dragging: false,
      cranks: [] as number[],
      stepped: [] as { pointer: Env['pointer']; nodes: number }[],
      drawn: 0,
      takes: false,
      tickMs: 320,
      sigil: '',
      burning: 0,
      input: () => f.takes,
      step: (env: Env, nodes: readonly unknown[]) => {
        f.stepped.push({ pointer: env.pointer, nodes: nodes.length })
        return ['tick_1', 'bell', 'piano:2.00']
      },
      draw: () => {
        f.drawn++
      },
      veil: () => undefined,
      lean: () => ({ x: 0, y: 0 }),
      ringStep: (direction: 1 | -1) => {
        f.cranks.push(direction)
        f.ticks += direction
      },
    }
    return f as unknown as Fake
  }

  it('is stepped and drawn with the ten points, hears nothing of the pointer, and speaks through its own voice only', () => {
    const scene = sceneOf('now') as Scene & { fps: number }
    const layer = fake()
    const heard: { names: readonly string[]; awake: boolean }[] = []
    useCircuit(layer, (names, awake) => heard.push({ names, awake }))
    const env = envOf('now', WIDE, false, { still: false, t: 5, pointer: { x: 800, y: 400 } })
    // none of the circuit's names reaches the stage: its bell would ring the cathedral
    expect(scene.step?.(env) ?? []).toEqual([])
    expect(layer.stepped).toEqual([{ pointer: null, nodes: 10 }])
    expect(heard).toEqual([{ names: ['tick_1', 'bell', 'piano:2.00'], awake: false }])
    render(scene, env)
    expect(layer.drawn).toBeGreaterThan(0)
    expect(scene.fps).toBe(0)
  })

  it('takes the ring off the seconds while wires run: a tooth for every tick, and back without a jump', () => {
    const scene = sceneOf('now') as Scene & { fps: number }
    const layer = fake()
    useCircuit(layer)
    const env = envOf('now', WIDE, false, { still: false, t: 5 })
    scene.step?.(env)
    const before = toothedRing.position(env.second)
    layer.awake = true
    scene.step?.(env)
    expect(toothedRing.held).toBe(true)
    expect(scene.fps).toBe(30)
    layer.ticks = 4
    scene.step?.({ ...env, second: env.second + 9 })
    expect(toothedRing.position(env.second + 9)).toBe((before + 4) % 60)
    layer.awake = false
    scene.step?.({ ...env, second: env.second + 9 })
    expect(toothedRing.held).toBe(false)
    expect(scene.fps).toBe(0)
    expect(toothedRing.position(env.second + 9)).toBe((before + 4) % 60)
    expect(toothedRing.position(env.second + 10)).toBe((before + 5) % 60)
  })

  it('is cranked by the ring, tooth for tooth, without the ring moving twice', () => {
    const scene = sceneOf('now')
    const layer = fake()
    useCircuit(layer)
    const env = envOf('now')
    const c = sheet('now', env).circle
    const at = (degrees: number): { x: number; y: number } => ({ x: c.x + Math.cos((degrees * Math.PI) / 180) * (c.r - 10), y: c.y + Math.sin((degrees * Math.PI) / 180) * (c.r - 10) })
    const before = toothedRing.position(env.second)
    scene.input?.({ type: 'down', ...at(20) }, env)
    for (const degrees of [26, 32.2]) scene.input?.({ type: 'move', ...at(degrees) }, env)
    expect(layer.cranks).toEqual([1, 1])
    scene.step?.(env)
    expect(toothedRing.position(env.second)).toBe((before + 2) % 60)
  })

  it('gets every gesture first, and a thread that it takes is not the ring\'s', () => {
    const scene = sceneOf('now')
    const layer = fake()
    useCircuit(layer)
    const env = envOf('now')
    const c = sheet('now', env).circle
    layer.takes = true
    expect(scene.input?.({ type: 'move', x: c.x + c.r - 10, y: c.y }, env)).toBe(true)
    expect(toothedRing.dragging).toBe(false)
  })

  it('sleeps unseen: the real circuit without wires changes nothing in the drawing', () => {
    const scene = sceneOf('now')
    const env = envOf('now')
    const plain = render(scene, env)
    useCircuit(createCircuit({ persist: null, now: () => 0 }))
    scene.step?.(env)
    expect(render(scene, env)).toEqual(plain)
  })
})

describe('the marks', () => {
  it('are set by hand: sixteen blocks for a product, eleven for a row of a city, all of them black', () => {
    expect(Object.keys(PRODUCT_STAMPS)).toEqual([...SYMBOLS])
    for (const [key, stamp] of Object.entries(PRODUCT_STAMPS)) {
      expect(stamp.length, key).toBe(MARK_BLOCKS)
      for (const row of stamp) expect(row, key).toMatch(/^[.\-+#]{16}$/)
    }
    for (const [key, stamp] of Object.entries(LIFE_STAMPS)) {
      expect(stamp.length, key).toBe(11)
      // one weight: paper or black, no greys
      for (const row of stamp) expect(row, key).toMatch(/^[.#]{11}$/)
      const black = stamp.join('').replace(/\./g, '').length
      expect(black, key).toBeGreaterThan(30)
      expect(black, key).toBeLessThan(90)
    }
    expect(new Set(Object.values(LIFE_STAMPS).map((stamp) => stamp.join('\n'))).size).toBe(12)
  })

  it('has one for every row of a city in the page, and for nothing else', () => {
    const index = readFileSync(resolve(root, 'index.html'), 'utf8')
    const keys: string[] = []
    for (const id of ['mainz', 'darmstadt', 'berlin'] as const) {
      const section = new RegExp(`<section[^>]*id="${id}"[\\s\\S]*?</section>`).exec(index)?.[0] ?? ''
      const rows = [...section.matchAll(/data-symbol="([a-z0-9]+)"/g)].map((m) => m[1])
      expect(ROWS[id], id).toEqual(rows)
      keys.push(...rows)
    }
    expect(keys.length).toBe(12)
    expect(Object.keys(LIFE_STAMPS)).toEqual(keys)
  })
})

describe('the seal of a city', () => {
  const CITIES = ['mainz', 'darmstadt', 'berlin'] as const
  const letters = (id: string, env: Env): Label | undefined => (sceneOf(id).labels?.(env) ?? []).find((l) => /^(Mz|Da|Be)$/.test(l.text))
  /** The characters in the square of the seal's middle, 22 across and 11 down. */
  const middle = (rows: readonly string[], at: { x: number; y: number }): string =>
    rows.slice(Math.round((at.y - 33) / 6), Math.round((at.y - 33) / 6) + 11).map((row) => row.slice(Math.round((at.x - 33) / 6) * 2, Math.round((at.x - 33) / 6) * 2 + 22)).join('\n')

  it('gives its two letters way to the mark of the row pointed at, twenty-two characters across, and takes them back', () => {
    for (const [view, narrow] of [[WIDE, false], [NARROW, true]] as const) {
      const seen = new Set<string>()
      for (const id of CITIES) {
        const scene = sceneOf(id)
        const env = envOf(id, view, narrow)
        const at = letters(id, env) as Label & { x: number; y: number }
        expect(at, id).toBeDefined()
        const plain = render(scene, env)
        expect(middle(plain, at).trim(), id).toBe('')
        for (const key of ROWS[id]) {
          const asked = { ...env, highlight: key }
          const marked = render(scene, asked)
          const stamp = LIFE_STAMPS[key]
          // block for block: black where the stamp is black, paper where it is paper
          expect(middle(marked, at).split('\n').map((row) => row.replace(/[^ ]/g, '#').replace(/ /g, '.')), key).toEqual(stamp.map((row) => [...row].map((ch) => ch + ch).join('')))
          expect(letters(id, asked), key).toBeUndefined()
          seen.add(middle(marked, at))
        }
        // no row pointed at: the letters again, the middle empty
        expect(middle(render(scene, env), at).trim()).toBe('')
        expect(letters(id, env)?.text).toBe(at.text)
      }
      expect(seen.size).toBe(12)
    }
  })

  it('is the same seal in all three, large enough to hold a mark inside its inner ring', () => {
    for (const [view, narrow] of [[WIDE, false], [NARROW, true]] as const) {
      const offsets = CITIES.map((id) => {
        const labels = sceneOf(id).labels?.(envOf(id, view, narrow)) ?? []
        const at = labels.find((l) => /^(Mz|Da|Be)$/.test(l.text)) as Label & { x: number }
        const name = labels.find((l) => /^[A-Z]{5,}$/.test(l.text)) as Label & { x: number }
        return Math.abs(name.x - at.x)
      })
      // the name stands 16 pixels off the ring
      expect(new Set(offsets).size).toBe(1)
      const r = offsets[0] - 16
      expect(r - Math.max(7, r * 0.16) - 2).toBeGreaterThan(Math.hypot(33, 33))
    }
  })

  it('answers only to the rows of its own city', () => {
    for (const id of CITIES) {
      const scene = sceneOf(id)
      const env = envOf(id)
      const plain = render(scene, env)
      for (const other of CITIES) {
        if (other === id) continue
        expect(render(scene, { ...env, highlight: ROWS[other][0] }), `${id}/${other}`).toEqual(plain)
      }
      expect(render(scene, { ...env, highlight: 'Sb' })).toEqual(plain)
      expect(letters(id, { ...env, highlight: 'Sb' })).toBeDefined()
    }
  })

  it('lets the mark surface in a fifth of a second and runs only as long as that takes', () => {
    for (const id of CITIES) {
      const scene = sceneOf(id) as Scene & { fps: number }
      const rest = id === 'mainz' ? 10 : 0
      const key = ROWS[id][0]
      const full = render(scene, envOf(id, WIDE, false, { highlight: key }))
      resetAsked()
      const moving = (t: number, highlight: string | null = key): Env => envOf(id, WIDE, false, { still: false, t, highlight })
      scene.step?.(moving(5, null))
      expect(scene.fps, id).toBe(rest)
      scene.step?.(moving(10))
      expect(scene.fps, id).toBe(30)
      for (const t of [10.05, 10.1, 10.15, 10.2, 10.25]) scene.step?.(moving(t))
      expect(scene.fps, id).toBe(rest)
      const plain = (rows: string[]): string[] => (id === 'mainz' ? rows.slice(0, 80) : rows)
      // (the river under the cathedral runs on: compare what stands above it)
      expect(plain(render(scene, moving(10.25)))).toEqual(plain(full))
      scene.step?.(moving(11, null))
      expect(scene.fps, id).toBe(30)
      for (const t of [11.05, 11.1, 11.15, 11.2]) scene.step?.(moving(t, null))
      expect(scene.fps, id).toBe(rest)
      expect(letters(id, moving(11.2, null))).toBeDefined()
    }
  })
})

describe('the tablet of a city', () => {
  const CITIES = ['mainz', 'darmstadt', 'berlin'] as const
  const KEY = { mainz: 'discord', darmstadt: 'tutor', berlin: 'artesiana' } as const
  const cut = (rows: readonly string[], x: number, y: number, cols: number, n: number): string[] => rows.slice(y / 6, y / 6 + n).map((row) => row.slice(x / 3, x / 3 + cols))

  it('stands over the list, in its column, where the page writes the words', () => {
    expect(COLUMN).toEqual({ edge: 24, wide: 360 })
    expect(PLAQUE.tall % 6).toBe(0)
    for (const view of [{ w: 1280, h: 800 }, WIDE, { w: 1920, h: 1080 }, { w: 2560, h: 1300 }]) {
      for (const id of CITIES) {
        const env = envOf(id, view)
        const s = sheet(id, env)
        const p = plaqueRect(id, env.w, env.h)
        expect(s.plaque).toEqual(p)
        const zone = s.zone as { x: number; y: number; w: number }
        // the same relation in all three, mirrored: the list's column, a fixed step above its head
        expect([p.x, p.w], id).toEqual([id === 'darmstadt' ? 24 : env.w - 24 - 360, 360])
        expect(p.y + p.h + PLAQUE.gap, id).toBe(Math.round(env.h * TEXT.at))
        expect(p.x).toBeGreaterThanOrEqual(zone.x)
        expect(p.x + p.w).toBeLessThanOrEqual(zone.x + zone.w)
        // and clear of the seal
        const seal = (sceneOf(id).labels?.(env) ?? []).find((l) => /^(Mz|Da|Be)$/.test(l.text)) as Label & { x: number; y: number }
        const dx = Math.max(p.x - seal.x, seal.x - (p.x + p.w), 0)
        const dy = Math.max(p.y - seal.y, seal.y - (p.y + p.h), 0)
        expect(Math.hypot(dx, dy), `${id} ${view.w}`).toBeGreaterThan(60 + 24)
      }
    }
    expect(sheet('mainz', envOf('mainz', NARROW, true)).plaque).toBeNull()
    expect(sheet('now', envOf('now')).plaque).toBeNull()
  })

  it('is paper until a row is first asked, then a frame in the figure\'s characters that stays', () => {
    for (const view of [WIDE, { w: 1920, h: 1080 }]) {
      for (const id of CITIES) {
        resetAsked()
        const scene = sceneOf(id)
        const env = envOf(id, view)
        const p = sheet(id, env).plaque as { x: number; y: number; w: number; h: number }
        const x = Math.round(p.x / 3) * 3
        const y = Math.round(p.y / 6) * 6
        const before = render(scene, env)
        render(scene, { ...env, highlight: KEY[id] })
        const after = render(scene, env)
        expect(after, id).not.toEqual(before)
        const frame = cut(after, x, y, 120, 19)
        const want = frameText(120, 19).split('\n')
        // the bold rule comes out as the darkest character, the fine one as something light, the room for the words empty
        frame.forEach((row, r) => {
          for (let c = 0; c < row.length; c++) {
            const [is, should] = [row[c], want[r][c]]
            if (should === '@') expect(is, `${id} ${r}/${c}`).toBe('@')
            else if (should !== ' ') expect(is, `${id} ${r}/${c}`).toMatch(/[.:\-=;]/)
            else if (r >= 3 && r < 16 && c >= 5 && c < 115) expect(is, `${id} ${r}/${c}`).toBe(' ')
          }
        })
        // outside the frame only the arm that carries it has changed, on the side of the trunk
        after.forEach((row, r) => {
          for (let c = 0; c < row.length; c++) {
            if (row[c] === before[r][c]) continue
            const inside = c >= x / 3 - 1 && c <= x / 3 + 120 && r >= y / 6 - 1 && r <= y / 6 + 19
            expect(inside, `${id} ${view.w}: ${r}/${c}`).toBe(true)
          }
        })
      }
    }
  })

  it('hangs on the arm of the seal: the arm ends at its side', () => {
    for (const view of [{ w: 1280, h: 800 }, WIDE, { w: 2560, h: 1300 }]) {
      for (const id of CITIES) {
        const env = envOf(id, view)
        const p = sheet(id, env).plaque as { x: number; y: number; w: number; h: number }
        const rows = render(sceneOf(id), env)
        // the cells just outside its near side, at two thirds of its height
        const col = id === 'darmstadt' ? Math.round((p.x + p.w) / 3) + 1 : Math.round(p.x / 3) - 4
        const at = Math.round((p.y + p.h * 0.66) / 6)
        const near = rows.slice(at - 2, at + 3).map((row) => row.slice(col, col + 3)).join('')
        expect(near.trim().length, `${id} ${view.w}`).toBeGreaterThan(0)
      }
    }
  })

  it('surfaces once and keeps the scene running only for that', () => {
    const scene = sceneOf('darmstadt') as Scene & { fps: number }
    const moving = (t: number, highlight: string | null): Env => envOf('darmstadt', WIDE, false, { still: false, t, highlight })
    scene.step?.(moving(1, null))
    expect(scene.fps).toBe(0)
    const empty = render(scene, moving(1, null))
    scene.step?.(moving(2, 'tutor'))
    expect(scene.fps).toBe(30)
    for (const t of [2.05, 2.1, 2.15, 2.2, 2.25]) scene.step?.(moving(t, 'tutor'))
    expect(scene.fps).toBe(0)
    for (const t of [3, 3.05, 3.1, 3.15, 3.2]) scene.step?.(moving(t, null))
    expect(scene.fps).toBe(0)
    // the row is left: the mark is gone, the tablet is not
    expect(render(scene, moving(3.2, null))).not.toEqual(empty)
    expect(render(scene, moving(3.2, null))).toEqual(render(scene, envOf('darmstadt')))
  })
})

describe('the cathedral bell', () => {
  const inside = { x: 400, y: 450 }
  const play = vi.fn()

  beforeEach(() => {
    play.mockClear()
    setBellPlayer(play)
  })
  afterEach(() => setBellPlayer())

  it('requests a strike on a click on the cathedral and never takes the gesture', () => {
    const scene = sceneOf('mainz')
    const env = envOf('mainz')
    expect(scene.input?.({ type: 'down', ...inside }, env)).toBe(false)
    expect(scene.input?.({ type: 'move', ...inside }, env)).toBe(false)
    expect(scene.input?.({ type: 'up', ...inside }, env)).toBe(true)
    expect(play).toHaveBeenCalledExactlyOnceWith(expect.any(Function), expect.any(Function))
  })

  it('ignores a release while text is selected', () => {
    const scene = sceneOf('mainz')
    const env = envOf('mainz')
    vi.stubGlobal('document', { getSelection: () => ({ isCollapsed: false }) })
    try {
      scene.input?.({ type: 'down', ...inside }, env)
      expect(scene.input?.({ type: 'up', ...inside }, env)).toBe(false)
      expect(play).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('rests four seconds between two strokes', () => {
    const scene = sceneOf('mainz')
    const env = envOf('mainz')
    const click = (second: number): boolean => {
      const at = { ...env, second }
      scene.input?.({ type: 'down', ...inside }, at)
      return scene.input?.({ type: 'up', ...inside }, at) === true
    }
    expect(click(env.second)).toBe(true)
    expect(click(env.second + 2)).toBe(false)
    expect(click(env.second + 4)).toBe(true)
    expect(play).toHaveBeenCalledTimes(2)
  })

  it('is silent for a drag (that is a selection), for a click beside the cathedral and for a gesture taken away', () => {
    const scene = sceneOf('mainz')
    const env = envOf('mainz')
    scene.input?.({ type: 'down', ...inside }, env)
    expect(scene.input?.({ type: 'up', x: inside.x + 40, y: inside.y }, env)).toBe(false)
    scene.input?.({ type: 'down', ...inside }, env)
    scene.input?.({ type: 'move', x: inside.x + 40, y: inside.y }, env)
    scene.input?.({ type: 'move', ...inside }, env)
    expect(scene.input?.({ type: 'up', ...inside }, env)).toBe(false)
    scene.input?.({ type: 'down', x: 1200, y: 1000 }, env)
    expect(scene.input?.({ type: 'up', x: 1200, y: 1000 }, env)).toBe(false)
    scene.input?.({ type: 'down', ...inside }, env)
    expect(scene.input?.({ type: 'cancel', ...inside }, env)).toBe(false)
    expect(scene.input?.({ type: 'up', ...inside }, env)).toBe(false)
    expect(play).not.toHaveBeenCalled()
  })

  it('is the only sound a scene makes', () => {
    const heard: string[] = []
    for (const t of [0, 1, 2.5, 3, 10, 60]) {
      const all = envs(WIDE, false, { still: false, t })
      scenes.forEach((scene, i) => heard.push(...(scene.step?.(all[i]) ?? [])))
    }
    expect(heard).toEqual([])
  })
})

describe('lettering', () => {
  const allowed = (label: Label): boolean =>
    /^(Mz|Da|Be)$/.test(label.text) ||
    (SYMBOLS as readonly string[]).includes(label.text) ||
    /^(MAINZ|DARMSTADT|BERLIN)$/.test(label.text) ||
    /^(\d{4}|–\d{4}|\d{4}–|\d{4}–\d{4})$/.test(label.text)

  it('is symbols, years and the names of the cities, nothing else', () => {
    for (const [view, narrow] of [[WIDE, false], [NARROW, true]] as const) {
      const all = envs(view, narrow)
      const labels = scenes.flatMap((scene, i) => scene.labels?.(all[i]) ?? [])
      expect(labels.length).toBeGreaterThan(12)
      expect(labels.length).toBeLessThan(24)
      for (const label of labels) expect(allowed(label), label.text).toBe(true)
    }
  })

  it('marks the nine products with their symbols, so the rows can point at them', () => {
    const labels = sceneOf('now').labels?.(envOf('now')) ?? []
    expect(labels.filter((l) => l.symbol).map((l) => l.symbol)).toEqual([...SYMBOLS])
  })

  it('never stands in the room kept for the text', () => {
    const all = envs(WIDE, false)
    scenes.forEach((scene, i) => {
      const zone = sheet(scene.id as 'sky', all[i]).zone
      if (!zone) return
      for (const label of scene.labels?.(all[i]) ?? []) {
        const [x, y] = 'arc' in label ? [label.arc.cx + Math.cos(label.arc.from) * label.arc.r, label.arc.cy + Math.sin(label.arc.from) * label.arc.r] : [label.x, label.y]
        const inside = x > zone.x && x < zone.x + zone.w && y > zone.y && y < zone.y + zone.h
        expect(inside, `${scene.id}: ${label.text}`).toBe(false)
      }
    })
  })
})

describe('the night', () => {
  it('is made of plain words, none of them the ones that were taken out', () => {
    expect(SKY_WORDS.length).toBeGreaterThan(60)
    for (const word of SKY_WORDS) expect(/^[\x20-\x7E]+$/.test(word), word).toBe(true)
    expect(SKY_WORDS.join('|')).not.toMatch(/followers|short videos|paper on Bitcoin|MandantLink|beats|two thousand people at once|Kirschgarten/i)
    for (const word of ['Skill Viewer', 'Sv', 'TikTok', 'a Discord server', 'a thousand members', 'second place', 'DiscordWallet', 'Jugend forscht', '15 million views a month']) {
      expect(SKY_WORDS).toContain(word)
    }
  })

  it('sets its words only where the drawing left the cells empty, and dims some of them', () => {
    const scene = sceneOf('sky')
    const env = envOf('sky')
    const s = surface()
    const tone = drawTone(scene, env, s)
    const { cols, rows } = gridOf(env.w, env.h, env.cell)
    const bare = toRows({ ...scene, rewrite: undefined }, env, tone).slice()
    const written = toRows(scene, env, tone).slice()
    let kept = 0
    let added = 0
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (bare[r][c] !== ' ') kept += written[r][c] === bare[r][c] ? 1 : 0
        else if (written[r][c] !== ' ') added++
      }
    }
    expect(kept).toBe(bare.join('').replace(/ /g, '').length)
    expect(added).toBeGreaterThan(1500)
    expect(written.join('\n')).toMatch(/[A-Za-z]{4,}/)
    // the veil draws only black, at two strengths
    const veil = createCanvas(cols, rows * 2)
    const g = veil.getContext('2d')
    g.setTransform(1 / env.cell, 0, 0, 1 / env.cell, 0, 0)
    scene.veil?.(g as unknown as CanvasRenderingContext2D, env)
    const alphas = new Set<number>()
    const data = g.getImageData(0, 0, cols, rows * 2).data
    for (let i = 3; i < data.length; i += 4) if (data[i] > 0) alphas.add(Math.round(data[i] / 25.5))
    expect(alphas.size).toBe(2)
  })

  it('launches its rocket once, when it is first seen in motion, without a sound', () => {
    const scene = sceneOf('sky')
    const env = envOf('sky', WIDE, false, { still: false, t: 100 })
    for (const t of [100, 101, 102.5, 103]) expect(scene.step?.({ ...env, t }) ?? []).toEqual([])
    const standing = render(scene, env)
    const gone = render(scene, { ...env, t: 130 })
    expect(gone).not.toEqual(standing)
    // the still always shows it standing
    resetSky()
    expect(scene.step?.(envOf('sky')) ?? []).toEqual([])
  })

  it('is the same sky at noon and at night, but for the moon in tonight\'s phase', () => {
    const scene = sceneOf('sky')
    const day = render(scene, envOf('sky'))
    const night = render(scene, envOf('sky', WIDE, false, { night: true }))
    const changed = day.map((row, i) => (row === night[i] ? -1 : i)).filter((i) => i >= 0)
    expect(changed.length).toBeGreaterThan(2)
    // small, and high up
    expect(changed.length).toBeLessThan(16)
    expect(Math.max(...changed) * 10).toBeLessThan(900 * 0.3)
    // new moon on 6 January 2000, full half a month later
    expect(moonPhase(new Date('2000-01-06T18:14:00Z'))).toBeCloseTo(0, 3)
    expect(moonPhase(new Date('2000-01-21T12:35:00Z'))).toBeCloseTo(0.5, 2)
    const phase = moonPhase(DATE)
    expect(phase).toBeGreaterThanOrEqual(0)
    expect(phase).toBeLessThan(1)
  })
})

describe('the stills in the page', () => {
  it('cuts a still into pieces that leave the empty paper out, and loses nothing', () => {
    const rows = Array.from({ length: 64 }, (_, r) => (r < 16 ? ' '.repeat(40) + '|#|' : r < 40 ? '' : r < 48 ? '   wide and left' + ' '.repeat(30) + '|#|' : ' '.repeat(40) + '|#|'))
    const cut = pieces(rows.join('\n'))
    const back = rows.map(() => '')
    for (const piece of cut) piece.lines.forEach((line, i) => (back[piece.row + i] = ' '.repeat(piece.col) + line))
    expect(back.map((row) => row.trimEnd())).toEqual(rows.map((row) => row.trimEnd()))
    // the blank band is gone, and the trunk alone is written without the paper left of it
    expect(cut.some((piece) => piece.row >= 16 && piece.row < 40)).toBe(false)
    expect(cut[0]).toMatchObject({ row: 0, col: 40 })
    expect(cut.reduce((n, piece) => n + piece.lines.join('\n').length, 0)).toBeLessThan(rows.join('\n').length / 2)
  })

  it('gives a scene the page has no box for a section of its own, after the scene before it', () => {
    const still: Still = { cols: 2, rows: 1, w: 6, h: 6, text: '##', labels: '', veil: null }
    const scene = (id: string): SceneStill => ({ id, cell: 3, dark: false, height: { wide: '900px', narrow: '600px' }, wide: still, narrow: still })
    const page = '<html><head></head><body><section class="scene"><div class="fig" data-scene="a"><!-- scene:a --></div></section><section class="scene"><div class="fig" data-scene="b"><!-- scene:b --></div></section></body></html>'
    const html = injectScenes(page, [scene('a'), scene('way-b'), scene('b')])
    const way = html.indexOf('<section class="scene way" aria-hidden="true">')
    expect(way).toBeGreaterThan(html.indexOf('<div class="fig" data-scene="a">'))
    expect(way).toBeLessThan(html.indexOf('<div class="fig" data-scene="b">'))
    expect(html).toContain('<div class="fig" data-scene="way-b"><pre')
    expect(html).toContain('[data-scene="way-b"]{--h:900px;--cell:3}')
    expect(html).not.toContain('<!-- scene:')
  })
})

describe('the strip: the sheet on a phone', () => {
  const PHONES = [320, 360, 375, 390, 412, 430, 460]
  const CITIES = ['mainz', 'darmstadt', 'berlin'] as const
  const page = readFileSync(resolve(root, 'index.html'), 'utf8')
  const style = readFileSync(resolve(root, 'src/style.css'), 'utf8')
  const block = style.slice(style.indexOf('@media (max-width: 699.98px)'))
  const plain = (html: string): string => html.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&')
  /** The lines `text` breaks into in a column `columns` characters wide: at spaces and after hyphens, like a browser. */
  const lines = (text: string, columns: number): number => {
    let count = 1
    let used = 0
    for (const word of text.split(' ')) {
      word.split(/(?<=-)/).forEach((part, i) => {
        const space = i === 0 && used > 0 ? 1 : 0
        if (used > 0 && used + space + part.length > columns) {
          count++
          used = part.length
        } else used += space + part.length
      })
    }
    return count
  }
  const rowsOf = (id: string): { when: string; text: string; more: string }[] => {
    const from = page.indexOf(`id="${id}"`)
    const section = page.slice(from, page.indexOf('</section>', from))
    return [...section.matchAll(/<span class="when">(.*?)<\/span><span>(.*?)<\/span><span class="more">(.*?)<\/span><\/li>/g)].map((m) => ({ when: plain(m[1]), text: plain(m[2]), more: plain(m[3]) }))
  }

  it('counts each city\'s rows as the page breaks them on its tablet, and keeps room for the longest second line', () => {
    // a tablet holds 38 characters and a half; the year takes ten and one stays free
    const column = STRIP.columns - 11
    for (const id of CITIES) {
      const rows = rowsOf(id)
      expect(rows.length, id).toBe(STRIP_ROWS[id].rows)
      expect(rows.every((row) => row.when.length <= 10), id).toBe(true)
      expect(rows.reduce((n, row) => n + lines(row.text, column), 0), id).toBe(STRIP_ROWS[id].lines)
      expect(Math.max(...rows.map((row) => lines(row.more, STRIP.columns))), id).toBe(STRIP_SLOT[id])
    }
  })

  it('sets the page\'s type by the strip\'s numbers, so every phone breaks the lines at the same words', () => {
    const edge = STRIP.margin + STRIP.inset
    expect(block).toContain(`--strip: min(100vw, ${STRIP.max}px);`)
    expect(block).toContain(`--type: calc((var(--strip) - ${2 * edge}px) / ${Number(((STRIP.columns + 0.5) * 0.6).toFixed(4))});`)
    expect(block).toContain(`--row: calc(var(--type) * ${STRIP.leading});`)
    expect(block).toContain(`--edge: ${edge}px;`)
    expect(block).toContain('text-rendering: geometricPrecision;')
    // the rows begin under the tablet's upper rule, and the second line stands under its lower one
    expect(block).toMatch(new RegExp(`\\.js:not\\(\\.plain\\) \\.scene:has\\(> \\.text > \\.rows\\) > \\.text \\{[^}]*top: ${STRIP.tablet + STRIP.pad}px;`))
    const plaque = /\n {2}\.plaque \{([^}]*)\}/.exec(block)?.[1] ?? ''
    expect(plaque).toContain(`margin-top: ${STRIP.pad + STRIP.after}px;`)
    expect(plaque).toContain(`height: calc(var(--row) * ${STRIP_SLOT.mainz});`)
    expect(STRIP_SLOT.darmstadt).toBe(STRIP_SLOT.mainz)
    // the second line has that one place: nothing waits at the window's edge or is laid over the sheet
    expect(style).not.toMatch(/position: (sticky|fixed);(?![^}]*top: -4rem)/)
    expect(block).toMatch(new RegExp(`#berlin \\.plaque \\{\\s*height: calc\\(var\\(--row\\) \\* ${STRIP_SLOT.berlin}\\);`))
    // 14.4 pixels on the phone most have; legible down to 360, and only the smallest falls under 13
    expect(stripType(390).size).toBeCloseTo((390 - 2 * edge) / 23.1, 6)
    expect(stripType(360).size).toBeGreaterThan(13)
    expect(stripType(320).size).toBeGreaterThan(11)
    expect(stripType(700).size).toBe(stripType(STRIP.max).size)
  })

  it('knows when the rows are not the rows a tablet was drawn for, and then the page gives the composition up', () => {
    for (const w of PHONES) {
      const { size, line } = stripType(w)
      for (const id of CITIES) {
        const list = (STRIP_ROWS[id].lines + (STRIP_ROWS[id].rows - 1) / 3) * line
        const years = 6 * size
        expect(fitsTablet(id, w, { list, years }), `${id} ${w}`).toBe(true)
        // a hair of rounding is not a misfit
        expect(fitsTablet(id, w, { list: list + 0.6, years: years - 0.4 })).toBe(true)
        // one line more, or wider characters: larger type than the page set, or another font
        expect(fitsTablet(id, w, { list: list + line, years })).toBe(false)
        expect(fitsTablet(id, w, { list, years: years * 1.1 })).toBe(false)
        expect(fitsTablet(id, w, { list: list * 2, years: years * 2 })).toBe(false)
      }
    }
    // the plain order: no tablet layout, every second line in sight, the slot gone, no word cut off
    expect(block).toMatch(/\.js\.plain \.text \.more \{[^}]*position: static;[^}]*clip-path: none;/)
    expect(block).toMatch(/\.js\.plain \.text > \[data-gloss\] \{\s*display: none;/)
    expect(block).toMatch(/\.js\.plain \.text \{\s*overflow-wrap: anywhere;/)
    expect(block.match(/\.js:not\(\.plain\) /g)?.length).toBe(3)
  })

  it('is one composition at every width: seal, tablet, the lines for a second line, the picture, all inside the strip', () => {
    for (const w of PHONES) {
      const view = { w, h: 844 }
      for (const id of CITIES) {
        const env = envOf(id, view, true)
        const tablet = sheet(id, env).tablet as { x: number; y: number; w: number; h: number }
        expect(tablet, id).toEqual(tabletRect(id, w))
        expect(tablet.x).toBe(STRIP.margin)
        expect(tablet.x + tablet.w).toBe(w - STRIP.margin)
        const { line } = stripType(w)
        const top = pictureTop(id, w)
        expect(top - (tablet.y + tablet.h)).toBeCloseTo(STRIP.after + STRIP_SLOT[id] * line + STRIP.gap, 6)
        expect(top).toBeLessThan(env.h - STRIP.tail)

        const rows = render(sceneOf(id), env)
        const cols = rows[0].length
        const blank = (r0: number, r1: number, c0: number, c1: number): boolean => rows.slice(r0, r1).every((row) => row.slice(c0, c1).trim() === '')
        const first = Math.round(tablet.y / 6)
        const last = first + Math.round(tablet.h / 6) - 1
        const left = Math.round(tablet.x / 3)
        const right = left + Math.round(tablet.w / 3) - 1
        // a fine rule above and below, a mark at each corner
        for (const r of [first, last]) expect(rows[r].slice(left, right + 1).replace(/ /g, '').length, `${id} ${w}`).toBeGreaterThan((right - left) * 0.9)
        expect(rows[first].slice(left + 3, right - 2), `${id} ${w}`).not.toMatch(/[@#%W]/)
        // paper where the page writes the rows, and the trunk does not run through it
        expect(blank(first + 1, last, left + 1, right), `${id} ${w} tablet`).toBe(true)
        // paper for the second line
        expect(blank(last + 1, Math.floor((top - STRIP.gap) / 6), 0, cols), `${id} ${w} slot`).toBe(true)
        // nothing runs out of the strip
        expect(blank(0, rows.length, 0, 2), `${id} ${w} left`).toBe(true)
        expect(blank(0, rows.length, cols - 2, cols), `${id} ${w} right`).toBe(true)
        // the trunk comes down to the tablet, and goes on under the picture
        const axis = Math.round(w / 2 / 3)
        expect(blank(first - 3, first, axis - 4, axis + 4), `${id} ${w} trunk above`).toBe(false)
        expect(blank(rows.length - 4, rows.length, axis - 4, axis + 4), `${id} ${w} trunk below`).toBe(false)
        // and the picture is there
        expect(inkOf(rows.slice(Math.floor(top / 6))), `${id} ${w} picture`).toBeGreaterThan(cols * 8)
      }
    }
  })

  it('ends every arm on the paper, well inside the strip', () => {
    const clear = Math.floor(STRIP.clear / 3) - 2
    for (const w of PHONES) {
      // (the first way carries the crown, whose rays leave the sheet on purpose)
      for (const id of [...CITIES, 'way-darmstadt', 'way-berlin', 'way-now']) {
        const rows = render(sceneOf(id), envOf(id, { w, h: 844 }, true))
        const upper = isWay(id) ? rows.length : Math.floor(STRIP.tablet / 6)
        const edges = rows.slice(0, upper).map((row) => row.slice(0, clear) + row.slice(row.length - clear))
        // (in the last way the top of the great circle may reach the edge: it is cut by nothing, it is the rim)
        expect(edges.slice(0, id === 'way-now' ? Math.floor(rows.length * 0.8) : upper).every((edge) => edge.trim() === ''), `${id} ${w}`).toBe(true)
      }
    }
  })

  it('sets the sky in level rows of whole words, without the rocket, and ends it on a whole row', () => {
    const tokens = new Set(SKY_WORDS.flatMap((word) => word.split(' ')))
    const scene = sceneOf('sky')
    for (const view of [{ w: 390, h: 844 }, { w: 320, h: 568 }, { w: 430, h: 932 }]) {
      const height = cssLength(scene.height.narrow, view)
      expect(height % 10, `${view.h}`).toBe(0)
      expect(height).toBeGreaterThan(view.h * 0.86 - 10)
      const env = envOf('sky', view, true)
      const rows = render(scene, env)
      // above the crown's burst: words, the thread on the axis, stars
      const upper = rows.slice(0, Math.floor(rows.length * 0.55))
      const runs = upper.flatMap((row) => row.match(/\S+/g) ?? []).filter((run) => run.length > 1 && /[A-Za-z0-9]/.test(run))
      expect(runs.length, `${view.w}`).toBeGreaterThan(30)
      expect(runs.filter((run) => !tokens.has(run)), `${view.w}`).toEqual([])
      // the same with and without the rocket's plate: it does not stand here
      expect(render(scene, { ...env, plates: {} })).toEqual(rows)
    }
    // (on wide windows the words stay on their rings)
    expect(unrounded(scene.height.wide)).toBeNull()
  })

  it('gives browsers without round() the sky\'s height unrounded', () => {
    const still: Still = { cols: 2, rows: 1, w: 6, h: 6, text: '##', labels: '', veil: null }
    const scene: SceneStill = { id: 'sky', cell: 5, dark: true, height: { wide: '900px', narrow: sceneOf('sky').height.narrow }, wide: still, narrow: still }
    const html = injectScenes('<html><head></head><body><div data-scene="sky"><!-- scene:sky --></div></body></html>', [scene])
    const plain = unrounded(scene.height.narrow) as string
    expect(plain).toBe('max(86svh, 560px)')
    expect(html).toContain(`@media (max-width: 699.98px){[data-scene="sky"]{--h:${plain}}@supports (height: round(down, 1px, 1px)){[data-scene="sky"]{--h:${scene.height.narrow}}}}`)
  })
})
