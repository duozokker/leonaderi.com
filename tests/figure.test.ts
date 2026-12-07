import { existsSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { cssLength, type Viewport } from '../src/ascii/length.ts'
import { cellOf, drawTone, gridOf, toRows, type Surface } from '../src/ascii/render.ts'
import type { Env, Label, Scene } from '../src/ascii/types.ts'
import { CITY_PLATE, PLATES, SYMBOLS, TEETH, TEXT, centreStage, nowClear, nowNodes, scenes, toothedRing } from '../src/figure/index.ts'
import { resetRing } from '../src/figure/now.ts'
import { sheet } from '../src/figure/sheet.ts'
import { resetSky } from '../src/figure/sky.ts'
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

/** The environments of all five scenes for a window, laid out the way the page lays them out on wide windows. */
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
  toothedRing.onCrank = null
  centreStage.taken = false
})

describe('the five scenes', () => {
  it('come in the order of the page, top first', () => {
    expect(scenes.map((s) => s.id)).toEqual(['sky', 'mainz', 'darmstadt', 'berlin', 'now'])
  })

  it('give heights that are CSS lengths the build can read', () => {
    for (const scene of scenes) {
      for (const [text, view] of [[scene.height.wide, WIDE], [scene.height.narrow, NARROW]] as const) {
        const px = cssLength(text, view)
        expect(Number.isFinite(px), `${scene.id}: ${text}`).toBe(true)
        expect(px).toBeGreaterThan(300)
        expect(px).toBeLessThan(2400)
      }
    }
  })

  it('only the sky is dark and only the sky sets larger characters', () => {
    expect(scenes.filter((s) => s.dark).map((s) => s.id)).toEqual(['sky'])
    expect(scenes.map((s) => cellOf(s))).toEqual([5, 3, 3, 3, 3])
  })

  it('name plates that exist, at the size the drawing counts on, each under 120 KB', async () => {
    const names = new Set(scenes.flatMap((scene) => scene.plates ?? []))
    expect([...names].sort()).toEqual(Object.values(CITY_PLATE).slice().sort())
    for (const name of names) {
      const file = resolve(root, 'public/plates', `${name}.png`)
      expect(existsSync(file), file).toBe(true)
      expect(statSync(file).size).toBeLessThan(120_000)
      const image = await loadImage(file)
      const spec = PLATES[name as keyof typeof PLATES]
      expect([image.width, image.height]).toEqual([spec.w, spec.h])
    }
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
        // every scene shows something, and none is a grey wall
        const inked = first.join('').replace(/ /g, '').length / (cols * rows)
        expect(inked, scene.id).toBeGreaterThan(0.01)
        expect(inked, scene.id).toBeLessThan(0.45)
      })
    })
  }

  it('works before the plates have arrived', () => {
    for (const env of envs(WIDE, false, { plates: {} })) {
      const scene = scenes.find((s) => cellOf(s) === env.cell && cssLength(s.height.wide, WIDE) === env.h) as Scene
      expect(() => render(scene, env)).not.toThrow()
    }
  })

  it('draws at night, with a pointer and with a highlighted product', () => {
    for (const [i, scene] of scenes.entries()) {
      const env = envs(WIDE, false, { night: true, sun: { el: -0.4, az: 0.2 }, pointer: { x: 700, y: 300 }, highlight: 'Tr' })[i]
      expect(() => render(scene, env)).not.toThrow()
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

  it('keeps the room for the text empty on wide windows', () => {
    for (const id of ['mainz', 'darmstadt', 'berlin'] as const) {
      const env = envOf(id)
      const rows = render(sceneOf(id), env)
      const left = id === 'darmstadt'
      const top = Math.round(env.h * TEXT.at)
      const x0 = left ? 0 : env.w - TEXT.wide
      let ink = 0
      for (let r = Math.ceil(top / 6); r < Math.floor((top + TEXT.tall[id]) / 6); r++) {
        ink += rows[r].slice(Math.ceil(x0 / 3), Math.floor((x0 + TEXT.wide) / 3)).replace(/ /g, '').length
      }
      expect(ink, id).toBe(0)
    }
  })

  it('lets nothing but the pale rim run behind the text of the last scene', () => {
    const env = envOf('now')
    const rows = render(sceneOf('now'), env)
    const top = env.h - TEXT.now.tall
    let heavy = 0
    let any = 0
    for (let r = Math.ceil(top / 6); r < rows.length; r++) {
      const part = rows[r].slice(0, Math.floor(TEXT.now.wide / 3))
      any += part.replace(/ /g, '').length
      heavy += part.replace(/[^#%@]/g, '').length
    }
    expect(any).toBeGreaterThan(0)
    expect(heavy).toBe(0)
  })
})

describe('the sheet', () => {
  it('has one axis, and every scene finds the crown and the great circle in the same place', () => {
    const all = envs(WIDE, false)
    const sheets = scenes.map((scene, i) => sheet(scene.id as 'sky', all[i]))
    expect(new Set(sheets.map((s) => s.axis)).size).toBe(1)
    sheets.forEach((s, i) => {
      // in page coordinates
      expect(s.crownY + all[i].pageTop).toBe(all[1].pageTop)
      expect(s.circle.y + all[i].pageTop).toBeCloseTo(sheets[4].circle.y + all[4].pageTop, 6)
      expect(s.circle.r).toBeCloseTo(sheets[4].circle.r, 6)
    })
    // too large for its box: the top of the rim rises into the scene above
    expect(sheets[4].circle.y - sheets[4].circle.r).toBeLessThan(0)
    expect(sheets[4].rooted).toBe(true)
  })

  it('keeps the vessels clear of the text at every wide width', () => {
    for (const w of [1180, 1280, 1440, 1728, 2200]) {
      const env = envOf('now', { w, h: 900 })
      for (const node of nowNodes(env).slice(1)) {
        const beside = node.x - node.r >= TEXT.now.wide - 1
        const above = node.y + node.r <= env.h - TEXT.now.tall
        expect(beside || above, `${w}: ${node.symbol}`).toBe(true)
        expect(node.x + node.r).toBeLessThanOrEqual(w)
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

  it('has a free middle for a picture, and empties it when asked', () => {
    const env = envOf('now')
    const clear = nowClear(env)
    const [centre] = nowNodes(env)
    expect([clear.x, clear.y]).toEqual([centre.x, centre.y])
    // 130 columns of 3 px
    expect(clear.r * 2).toBeGreaterThan(390)
    const scene = sceneOf('now')
    centreStage.taken = true
    const rows = render(scene, env)
    centreStage.taken = false
    const reach = clear.r - 6
    let ink = 0
    for (let r = 0; r < rows.length; r++) {
      const dy = r * 6 + 3 - clear.y
      if (Math.abs(dy) >= reach) continue
      const half = Math.sqrt(reach * reach - dy * dy)
      ink += rows[r].slice(Math.ceil((clear.x - half) / 3), Math.floor((clear.x + half) / 3)).replace(/ /g, '').length
    }
    expect(ink).toBe(0)
    expect(render(scene, env).join('')).not.toBe(rows.join(''))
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

  it('can be dragged by its rim: a tick and a call for every tooth, then it runs the other way', () => {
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
    // inside the circle nothing can be dragged
    expect(scene.input?.({ type: 'down', ...{ x: c.x + 60, y: c.y + 60 } }, env)).toBe(false)
    expect(scene.input?.({ type: 'down', ...at(20) }, env)).toBe(true)
    expect(toothedRing.dragging).toBe(true)
    // three teeth clockwise, in small moves
    for (const degrees of [23, 29, 35, 38.2]) scene.input?.({ type: 'move', ...at(degrees) }, env)
    expect(cranks).toEqual([1, 1, 1])
    expect(toothedRing.position(env.second)).toBe((before + 3) % 60)
    expect(scene.step?.(env)).toEqual(['tick_1', 'tick_2', 'tick_3'].map((_, i) => `tick_${((before + i) % 3) + 1}`))
    expect(scene.input?.({ type: 'up', ...at(38.2) }, env)).toBe(true)
    expect(scene.step?.(env)).toEqual(['clack'])
    expect(toothedRing.direction).toBe(-1)
    // no jump on letting go, and from now on backwards
    expect(toothedRing.position(env.second)).toBe((before + 3) % 60)
    expect(toothedRing.position(env.second + 2)).toBe((before + 1) % 60)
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
    expect(SKY_WORDS.join('|')).not.toMatch(/tiktok|followers|thousand members|paper on Bitcoin|MandantLink|beats/i)
    for (const word of ['Skill Viewer', 'Sv', 'short videos', 'DiscordWallet', 'Jugend forscht', '15 million views a month']) expect(SKY_WORDS).toContain(word)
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

  it('launches its rocket once, when it is first seen in motion, and says so', () => {
    const scene = sceneOf('sky')
    const env = envOf('sky', WIDE, false, { still: false, t: 100 })
    expect(scene.step?.(env) ?? []).toEqual([])
    expect(scene.step?.({ ...env, t: 101 }) ?? []).toEqual([])
    expect(scene.step?.({ ...env, t: 102.5 })).toEqual(['rocket'])
    expect(scene.step?.({ ...env, t: 103 }) ?? []).toEqual([])
    const standing = render(scene, env)
    const gone = render(scene, { ...env, t: 130 })
    expect(gone).not.toEqual(standing)
    // the still always shows it standing
    resetSky()
    expect(scene.step?.(envOf('sky')) ?? []).toEqual([])
  })
})
