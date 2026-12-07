import { describe, expect, it, vi } from 'vitest'
import type { Env } from '../src/ascii/types.ts'
import { ageAt, wireLook } from '../src/circuit/draw.ts'
import { createCircuit as createLayer, type CircuitNode, type Persist } from '../src/circuit/layer.ts'
import {
  advance,
  at,
  bit,
  createCircuit,
  createClock,
  createNoteGate,
  cutVessel,
  decode,
  delay,
  elementOf,
  encode,
  gateNotes,
  HISTORY,
  MAX_WIRES,
  pitchOf,
  rewind,
  step,
  toggleWire,
  type Circuit,
  type Wire,
} from '../src/circuit/logic.ts'
import { parseSound } from '../src/circuit/sound.ts'

const wires = (spec: string): Wire[] => decode(spec.replace(/ /g, '.'))

/** Runs a build: wire i is drawn before tick 1 + i * spacing. Returns the ignitions of every tick (index = tick). */
function run(spec: string, ticks: number, spacing = 1, held: (t: number) => boolean = () => false): { c: Circuit; lit: number[][] } {
  const all = wires(spec)
  const c = createCircuit()
  const lit: number[][] = [[]]
  for (let t = 1; t <= ticks; t++) {
    const i = (t - 1) / spacing
    if (Number.isInteger(i) && i < all.length) expect(toggleWire(c, all[i].a, all[i].b)).toBe('made')
    const r = step(c, held(t))
    const vs: number[] = []
    for (let v = 1; v <= 9; v++) if (bit(r.lit, v)) vs.push(v)
    lit.push(vs)
  }
  return { c, lit }
}

const phrase = (lit: number[][], from: number, length: number): string[] =>
  lit.slice(from, from + length).map((vs) => (vs.length ? vs.join('+') : '-'))

/** Whether two cyclic sequences are the same up to rotation. */
function sameCycle(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false
  const s = a.join(' ')
  return [...b, ...b].join(' ').includes(s)
}

describe('the rule: a vessel burns when nothing reaching it burns', () => {
  it('a source into a vessel leaves it dark', () => {
    const c = createCircuit(wires('12'))
    for (let i = 0; i < 6; i++) step(c, false)
    expect(bit(at(c, 1), 1)).toBe(1)
    expect(bit(at(c, 1), 2)).toBe(0)
  })

  it('NOR truth table: only two dark feeders let a vessel burn', () => {
    // 1 -> 3 and 2 -> 3; 4 -> 1 puts 1 out, 5 -> 2 puts 2 out
    const cases: Array<[string, number, number, number]> = [
      ['13 23', 1, 1, 0],
      ['13 23 41', 0, 1, 0],
      ['13 23 52', 1, 0, 0],
      ['13 23 41 52', 0, 0, 1],
    ]
    for (const [spec, one, two, three] of cases) {
      const c = createCircuit(wires(spec))
      for (let i = 0; i < 12; i++) step(c, false)
      expect([bit(at(c, 1), 1), bit(at(c, 1), 2), bit(at(c, 1), 3)], spec).toEqual([one, two, three])
    }
  })

  it('the first wire: its source ignites, its target wakes dark and stays dark (the first denial)', () => {
    const c = createCircuit()
    toggleWire(c, 1, 2)
    const masks = [step(c, false), step(c, false), step(c, false)].map((r) => [bit(r.mask, 1), bit(r.mask, 2)])
    expect(masks).toEqual([
      [1, 0],
      [1, 0],
      [1, 0],
    ])
    // then a third vessel fed by the dark one ignites a tick after it wakes
    toggleWire(c, 2, 3)
    expect(bit(step(c, false).mask, 3)).toBe(0)
    expect(bit(step(c, false).lit, 3)).toBe(1)
  })

  it('no sources: a lone vessel with a wire out burns, sleeping vessels never do', () => {
    const c = createCircuit(wires('12'))
    const r = step(c, false)
    expect(bit(r.mask, 1)).toBe(1)
    for (let v = 3; v <= 9; v++) expect(bit(r.mask, v)).toBe(0)
  })

  it('reads only the past: the order of the wires does not matter', () => {
    const a = run('12 23 34 45 56 67 78 89 91', 60).lit
    const b = run('91 89 78 67 56 45 34 23 12', 60, 1)
    // the same machine built in another order differs only while it is being built
    const c = createCircuit(wires('91 89 78 67 56 45 34 23 12'))
    const d = createCircuit(wires('12 23 34 45 56 67 78 89 91'))
    for (let i = 0; i < 40; i++) expect(step(c, false).mask).toBe(step(d, false).mask)
    expect(a.length).toBe(b.lit.length)
  })

  it('the centre burns only while held, and only when it has a wire', () => {
    const c = createCircuit(wires('01 12'))
    expect(bit(step(c, true).mask, 0)).toBe(1)
    expect(bit(step(c, false).mask, 0)).toBe(0)
    const lone = createCircuit(wires('12'))
    expect(bit(step(lone, true).mask, 0)).toBe(0)
  })

  it('build 1, the key: hold the centre and 2 rings two ticks later; let go and 1 rings', () => {
    // 1 wakes fed by the centre, so it wakes dark and ignites a tick later
    expect(run('01 12', 3).lit.slice(1)).toEqual([[], [1], []])
    const { lit } = run('01 12', 30, 1, (t) => t >= 10 && t < 20)
    // released, 1 burns and 2 is dark; held from tick 10, 1 goes out at 11 and 2 rings at 12
    expect(lit[12]).toEqual([2])
    expect(lit.slice(10, 12).flat()).toEqual([])
    // let go at 20: 1 rings at 21
    expect(lit[21]).toEqual([1])
  })
})

describe('delay = distance around the rim', () => {
  it('measures the skipped vessels, 1 to 4 ticks; out of the centre always 1', () => {
    expect(delay({ a: 1, b: 5 })).toBe(4)
    expect(delay({ a: 1, b: 6 })).toBe(4)
    expect(delay({ a: 1, b: 9 })).toBe(1)
    expect(delay({ a: 9, b: 1 })).toBe(1)
    expect(delay({ a: 2, b: 4 })).toBe(2)
    for (let b = 1; b <= 9; b++) expect(delay({ a: 0, b: b as Wire['b'] })).toBe(1)
  })
})

describe('build 2: the turning rim', () => {
  const RIM = '12 23 34 45 56 67 78 89 91'
  const ORDER = ['9', '2', '4', '6', '8', '1', '3', '5', '7']

  for (const spacing of [5, 1]) {
    it(`rings 9 2 4 6 8 1 3 5 7, one every 2 ticks, built one wire per ${spacing} tick(s)`, () => {
      const { lit } = run(RIM, 200, spacing)
      const hits = lit.map((vs, t) => ({ t, vs })).filter((h) => h.t > 100 && h.vs.length)
      expect(hits.every((h) => h.vs.length === 1)).toBe(true)
      for (let i = 1; i < hits.length; i++) expect(hits[i].t - hits[i - 1].t).toBe(2)
      expect(sameCycle(hits.slice(0, 9).map((h) => String(h.vs[0])), ORDER)).toBe(true)
      // and it keeps that order: one 18-tick cycle later the same vessel rings
      expect(hits[9].vs).toEqual(hits[0].vs)
    })
  }
})

describe('build 3: the music box with a hand', () => {
  const BOX = '12 23 31 56 67 78 89 95 34 64 01'
  // opus.md, 16 steps, cyclic
  const SPEC = '2 8 - 1 - 3 5 - 2+7 - 4+9 1 - 3 - 6'.split(' ')

  it('has period 16 and plays exactly the phrase of the specification when built one wire per tick', () => {
    const { lit } = run(BOX, 160, 1)
    expect(phrase(lit, 100, 16)).toEqual(phrase(lit, 116, 16))
    expect(phrase(lit, 100, 8)).not.toEqual(phrase(lit, 108, 8))
    expect(sameCycle(phrase(lit, 100, 16), SPEC)).toBe(true)
  })

  it('built at the replay pace (one wire per 5 ticks) it plays another of its phases, still period 16', () => {
    // the phrase depends on how the loops were closed in time: the specification's phrase is one of eight phases
    const { lit } = run(BOX, 200, 5)
    const got = phrase(lit, 140, 16)
    expect(got).toEqual(phrase(lit, 156, 16))
    expect(sameCycle(got, '6 4 1+8 - 3 - - 2+5 - 7 1+4 9 3 - - 2'.split(' '))).toBe(true)
    expect(sameCycle(got, SPEC)).toBe(false)
  })

  it('a 3-tick hold of the centre shifts the phrase, depending on when it falls', () => {
    const ignitions = (lit: number[][], from: number): string[] => phrase(lit, from, 16).filter((s) => s !== '-')
    const shifted = run(BOX, 200, 1, (t) => t >= 103 && t < 106).lit
    expect(phrase(shifted, 140, 16)).toEqual(phrase(shifted, 156, 16))
    expect(sameCycle(ignitions(shifted, 140), '1 5 3 7 2+9 4 1 3+6 8 2'.split(' '))).toBe(true)
    // a hold that falls while 1 is already dark changes nothing
    const same = run(BOX, 200, 1, (t) => t >= 100 && t < 103).lit
    expect(sameCycle(phrase(same, 140, 16), SPEC)).toBe(true)
  })
})

describe('rewind', () => {
  it('restores the mask before the step and gives the reverse ignitions', () => {
    const c = createCircuit(wires('12 23 34 45 56 67 78 89 91'))
    for (let i = 0; i < 30; i++) step(c, false)
    const before = at(c, 1)
    const r = step(c, false)
    const back = rewind(c)
    expect(back?.mask).toBe(before)
    // what went out in the step burns again on the way back
    expect(back?.lit).toBe(before & ~r.mask & 0x3fe)
  })

  it('keeps sixty states and stops at the oldest', () => {
    const c = createCircuit(wires('12'))
    for (let i = 0; i < 100; i++) step(c, false)
    expect(c.hist.length).toBe(HISTORY + 1)
    let n = 0
    while (rewind(c)) n++
    expect(n).toBe(HISTORY)
    expect(rewind(c)).toBeNull()
  })
})

describe('making and cutting', () => {
  it('draws, cuts, refuses and rejects', () => {
    const c = createCircuit()
    expect(toggleWire(c, 1, 2)).toBe('made')
    expect(toggleWire(c, 2, 1)).toBe('made')
    expect(toggleWire(c, 1, 2)).toBe('cut')
    expect(toggleWire(c, 3, 3)).toBe('invalid')
    expect(toggleWire(c, 3, 0)).toBe('invalid')
    expect(toggleWire(c, 10, 1)).toBe('invalid')
    expect(c.wires).toEqual([{ a: 2, b: 1 }])
  })

  it('refuses the 25th wire', () => {
    const c = createCircuit()
    let made = 0
    for (let a = 0; a <= 9; a++) for (let b = 1; b <= 9; b++) if (toggleWire(c, a, b) === 'made') made++
    expect(made).toBe(MAX_WIRES)
    expect(toggleWire(c, 9, 8)).toBe('refused')
  })

  it('cuts a vessel, and the centre cuts everything', () => {
    const c = createCircuit(wires('01 12 23 31'))
    expect(cutVessel(c, 1)).toBe(3)
    expect(encode(c.wires)).toBe('23')
    expect(cutVessel(c, 0)).toBe(1)
    expect(c.wires).toEqual([])
  })

  it('names the element of each awake vessel by its inputs', () => {
    const ws = wires('12 13 23 01')
    expect(elementOf(ws, 1)).toBe('water')
    expect(elementOf(ws, 2)).toBe('water')
    expect(elementOf(ws, 3)).toBe('air')
    expect(elementOf(wires('12'), 1)).toBe('fire')
    expect(elementOf(ws, 9)).toBeNull()
    expect(elementOf(ws, 0)).toBeNull()
  })
})

describe('the sigil', () => {
  it('round-trips in build order', () => {
    for (const s of ['12', '12.23.31', '01.19.98.21', '91.89.78.67.56.45.34.23.12']) expect(encode(decode(s))).toBe(s)
    expect(encode(decode('#12.23'))).toBe('12.23')
  })

  it('rejects anything invalid whole', () => {
    const junk = ['', '#', '1', '123', '12.', '.12', '12..23', '12.2', 'ab', '12.34.x5', '11', '12.33', '10', '12.20', '12.12', ' 12', '12 ', '12.23\n', '#12#', '١٢']
    for (const s of junk) expect(decode(s), JSON.stringify(s)).toEqual([])
    expect(decode(null)).toEqual([])
    const pairs: string[] = []
    for (let a = 0; a <= 9; a++) for (let b = 1; b <= 9; b++) if (a !== b) pairs.push(`${a}${b}`)
    const many = pairs.slice(0, 25).join('.')
    expect(decode(many)).toEqual([])
    expect(decode(many.split('.').slice(0, 24).join('.')).length).toBe(24)
  })
})

describe('sound', () => {
  it('lets at most two ignitions a tick sound, lowest first, and each vessel once per four ticks', () => {
    const gate = createNoteGate()
    const all = 0x3fe
    expect(gateNotes(gate, all, 1)).toEqual([1, 2])
    expect(gateNotes(gate, all, 2)).toEqual([3, 4])
    expect(gateNotes(gate, 0b110, 3)).toEqual([])
    expect(gateNotes(gate, 0b110, 4)).toEqual([])
    expect(gateNotes(gate, 0b110, 5)).toEqual([1, 2])
  })

  it('tunes the vessels to F# minor pentatonic from the piano A3, under 6 cents out of tune', () => {
    const scale = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((v) => Math.round(pitchOf(v as Wire['b'])) + 0)
    expect(scale).toEqual([-3, 0, 2, 4, 7, 9, 12, 14, 16])
    for (let v = 1; v <= 9; v++) expect(Math.abs(pitchOf(v as Wire['b']) - Math.round(pitchOf(v as Wire['b'])))).toBeLessThan(0.06)
    expect(parseSound(`piano:${pitchOf(4).toFixed(2)}`)).toEqual({ name: 'piano', semitones: 3.95 })
    expect(parseSound('tick_3')).toEqual({ name: 'tick_3', semitones: 0 })
  })
})

describe('the clock', () => {
  it('runs at most one tick per frame and never catches up', () => {
    const k = createClock(320)
    expect(advance(k, 16)).toBe(0)
    let n = 0
    for (let i = 0; i < 100; i++) n += advance(k, 16)
    expect(n).toBe(5) // 1616 ms
    expect(advance(k, 900)).toBe(1)
    expect(k.acc).toBe(0)
    expect(advance(k, 5000)).toBe(0)
    expect(k.acc).toBe(0)
    expect(advance(k, Number.NaN)).toBe(0)
    expect(advance(k, -10)).toBe(0)
  })
})

describe('the drawing of a wire', () => {
  it('segment i of d shows the source i ticks ago when the move has run', () => {
    expect([0, 0.3, 0.6, 0.99].map((u) => ageAt(u, 3, 1))).toEqual([0, 0, 1, 2])
    expect([0, 0.3, 0.6, 0.99].map((u) => ageAt(u, 3, 0))).toEqual([1, 1, 2, 3])
  })

  it('carries a front from the source to the target in exactly its delay', () => {
    const c = createCircuit(wires('15'))
    const w = c.wires[0]
    const ends = { p: { x: 0, y: 0 }, q: { x: 100, y: 0 } }
    step(c, false) // 1 ignites
    const look = (p: number) => wireLook(c, w, ends, p, true)
    expect(look(0).beads).toEqual([])
    expect(look(0.5).beads).toEqual([0.125])
    step(c, false)
    expect(look(1).beads).toEqual([0.5])
    expect(look(1).burning).toEqual([[0, 0.5]])
  })
})

// ---------- the layer, without a browser

const NODES: CircuitNode[] = [
  { symbol: 'Sol', x: 500, y: 500, r: 30 },
  ...['Sb', 'Ar', 'A2', 'Md', 'Tr', 'Pb', 'Ba', 'Ks', 'Sv'].map((symbol, i) => {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / 9
    return { symbol, x: 500 + Math.cos(a) * 300, y: 500 + Math.sin(a) * 300, r: 15 }
  }),
]

function envAt(t: number, extra: Partial<Env> = {}): Env {
  return {
    w: 1000,
    h: 1000,
    cell: 3,
    narrow: false,
    pageTop: 0,
    pageHeight: 1000,
    date: new Date(0),
    second: 0,
    t,
    sun: { el: 0.5, az: 3 },
    night: false,
    pointer: null,
    highlight: null,
    plates: {},
    still: false,
    ...extra,
  }
}

function rig(stored: string | null = null, still = false) {
  let ms = 0
  const written: string[] = []
  const persist: Persist = { read: () => stored, write: (s) => void written.push(s) }
  const layer = createLayer({ persist, now: () => ms, vibrate: () => {}, clearSelection: () => {}, selecting: () => false })
  const sounds: string[] = []
  const frame = (dt = 16, extra: Partial<Env> = {}) => {
    ms += dt
    sounds.push(...layer.step(envAt(ms / 1000, { still, ...extra }), NODES))
  }
  const send = (type: 'down' | 'move' | 'up' | 'cancel', x: number, y: number, pointerType = 'mouse') =>
    layer.input({ type, x, y, pointerType }, envAt(ms / 1000, { still }), NODES)
  const drag = (from: number, to: { x: number; y: number }) => {
    const a = NODES[from]
    send('move', a.x, a.y)
    send('down', a.x, a.y)
    const taken = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((i) => send('move', a.x + ((to.x - a.x) * i) / 10, a.y + ((to.y - a.y) * i) / 10))
    send('up', to.x, to.y)
    return taken
  }
  const wire = (a: number, b: number) => drag(a, NODES[b])
  const wait = (msTotal: number) => {
    for (let i = 0; i < msTotal / 16; i++) frame()
  }
  return { layer, written, sounds, frame, send, drag, wire, wait, advanceMs: (d: number) => (ms += d) }
}

describe('the layer', () => {
  it('takes nothing that does not start on a vessel, and stays silent and unchanged', () => {
    const r = rig()
    expect(r.send('down', 100, 100)).toBe(false)
    for (let i = 0; i < 20; i++) expect(r.send('move', 100 + i * 30, 100 + i * 20)).toBe(false)
    expect(r.send('up', 700, 500)).toBe(false)
    r.wait(3000)
    expect(r.sounds).toEqual([])
    expect(r.layer.awake).toBe(false)
    expect(r.written).toEqual([])
  })

  it('a mouse press on a vessel is not taken until it moves 8 px; then the thread is out', () => {
    const r = rig()
    const a = NODES[1]
    r.send('move', a.x, a.y)
    expect(r.send('down', a.x, a.y)).toBe(false)
    expect(r.send('move', a.x + 5, a.y + 5)).toBe(false)
    expect(r.layer.dragging).toBe(false)
    expect(r.send('move', a.x + 12, a.y)).toBe(true)
    expect(r.layer.dragging).toBe(true)
    r.frame()
    expect(r.sounds).toEqual(['tick_1'])
  })

  it('a touch that moves before 350 ms is a scroll and is never taken; a hold then a move is', () => {
    const r = rig()
    const a = NODES[2]
    expect(r.send('down', a.x, a.y, 'touch')).toBe(false)
    r.advanceMs(100)
    expect(r.send('move', a.x, a.y + 20, 'touch')).toBe(false)
    r.advanceMs(400)
    expect(r.send('move', a.x, a.y + 60, 'touch')).toBe(false)
    expect(r.send('up', a.x, a.y + 60, 'touch')).toBe(false)
    expect(r.send('down', a.x, a.y, 'touch')).toBe(false)
    r.advanceMs(360)
    expect(r.send('move', a.x + 3, a.y, 'touch')).toBe(true)
  })

  it('measures a touch hold with the pointer timestamps while scene time is frozen', () => {
    const layer = createLayer({ persist: null, vibrate: () => {}, clearSelection: () => {} })
    const env = envAt(3, { still: true })
    const a = NODES[1]
    const b = NODES[2]
    expect(layer.input({ type: 'down', x: a.x, y: a.y, pointerType: 'touch', time: 100 }, env, NODES)).toBe(false)
    expect(layer.input({ type: 'move', x: b.x, y: b.y, pointerType: 'touch', time: 500 }, env, NODES)).toBe(true)
    expect(layer.input({ type: 'up', x: b.x, y: b.y, pointerType: 'touch', time: 510 }, env, NODES)).toBe(true)
    expect(layer.sigil).toBe('12')
  })

  it('replays a held touch silently and keeps its wire', () => {
    const vibrate = vi.fn()
    const clearSelection = vi.fn()
    const layer = createLayer({ persist: null, vibrate, clearSelection })
    const env = envAt(3, { still: true })
    const a = NODES[1]
    const b = NODES[2]
    layer.input({ type: 'down', ...a, pointerType: 'touch', time: 100 }, env, NODES, true)
    layer.input({ type: 'move', ...b, pointerType: 'touch', time: 500 }, env, NODES, true)
    layer.input({ type: 'up', ...b, pointerType: 'touch', time: 510 }, env, NODES, true)
    expect(layer.sigil).toBe('12')
    expect(layer.step(env, NODES)).toEqual([])
    expect(vibrate).not.toHaveBeenCalled()
    expect(clearSelection).not.toHaveBeenCalled()
  })

  it('without a pointer type, a press with no hover before it is treated as touch', () => {
    const r = rig()
    const a = NODES[3]
    expect(r.layer.input({ type: 'down', x: a.x, y: a.y }, envAt(0), NODES)).toBe(false)
    expect(r.layer.input({ type: 'move', x: a.x + 20, y: a.y }, envAt(0), NODES)).toBe(false)
  })

  it('a thread let go on a vessel makes a wire, the first vessel ignites with its note, the hash follows', () => {
    const r = rig()
    expect(r.wire(1, 2).some(Boolean)).toBe(true)
    expect(r.layer.sigil).toBe('12')
    expect(r.written).toEqual(['12'])
    expect(r.layer.awake).toBe(true)
    r.wait(700)
    // the whole drag fell between two frames here, and a frame lets one tick through
    expect(r.sounds.filter((s) => s.startsWith('tick_'))).toEqual(['tick_1'])
    expect(r.sounds.filter((s) => s.startsWith('piano:'))).toEqual([`piano:${pitchOf(1).toFixed(2)}`])
  })

  it('let go on nothing, the thread falls back; let go on its own vessel, the vessel is cut free', () => {
    const r = rig()
    r.drag(1, { x: 700, y: 700 })
    expect(r.layer.sigil).toBe('')
    r.wire(1, 2)
    r.wire(3, 1)
    expect(r.layer.sigil).toBe('12.31')
    // out and back home
    const a = NODES[1]
    r.send('move', a.x, a.y)
    r.send('down', a.x, a.y)
    r.send('move', a.x + 80, a.y + 40)
    r.send('move', a.x + 2, a.y + 1)
    expect(r.send('up', a.x + 2, a.y + 1)).toBe(true)
    expect(r.layer.sigil).toBe('')
    expect(r.written.at(-1)).toBe('')
  })

  it('the same wire drawn again is cut; from the centre back home cuts everything', () => {
    const r = rig()
    r.wire(1, 2)
    r.wire(2, 3)
    r.wire(1, 2)
    expect(r.layer.sigil).toBe('23')
    r.wire(0, 4)
    const c = NODES[0]
    r.send('move', c.x, c.y)
    r.send('down', c.x, c.y)
    r.send('move', c.x + 120, c.y)
    r.send('move', c.x, c.y)
    r.send('up', c.x, c.y)
    expect(r.layer.sigil).toBe('')
    expect(r.layer.awake).toBe(false)
  })

  it('a loaded sigil is dormant: drawn, dark, still and silent until the first press, then replays one wire per 5 ticks', () => {
    const r = rig('12.23.31')
    expect(r.layer.sigil).toBe('12.23.31')
    expect(r.layer.awake).toBe(false)
    r.wait(5000)
    expect(r.sounds).toEqual([])
    expect(r.layer.ticks).toBe(0)
    const a = NODES[5]
    r.send('move', a.x, a.y)
    r.send('down', a.x, a.y)
    r.send('up', a.x, a.y)
    expect(r.layer.awake).toBe(true)
    r.frame()
    expect(r.sounds).toEqual(['tick_1'])
    const ticks = () => r.sounds.filter((s) => s.startsWith('tick_'))
    r.wait(320 * 5 + 100)
    expect(ticks()).toEqual(['tick_1', 'tick_2'])
    r.wait(320 * 5)
    expect(ticks()).toEqual(['tick_1', 'tick_2', 'tick_3'])
    expect(r.layer.sigil).toBe('12.23.31')
  })

  it('under reduced motion it never ticks by itself; the ring cranks and rewinds it; nothing leans', () => {
    const r = rig(null, true)
    r.wire(1, 2)
    r.wait(3000)
    expect(r.layer.ticks).toBe(0)
    r.layer.ringStep(1)
    r.layer.ringStep(1)
    expect(r.layer.ticks).toBe(2)
    r.layer.ringStep(-1)
    expect(r.layer.ticks).toBe(1)
    r.frame(16, { pointer: { x: NODES[3].x + 10, y: NODES[3].y } })
    expect(r.layer.lean(NODES[3].x, NODES[3].y)).toEqual({ x: 0, y: 0 })
  })

  it('a dormant sigil woken under reduced motion arrives complete, as the replay would have left it', () => {
    const r = rig('12.23.31', true)
    const a = NODES[1]
    r.send('move', a.x, a.y)
    r.send('down', a.x, a.y)
    r.send('up', a.x, a.y)
    r.frame()
    expect(r.sounds).toEqual(['tick_1'])
    expect(r.layer.ticks).toBe(10)
  })

  it('the ring does nothing to a circuit that sleeps', () => {
    const r = rig('12.23')
    r.layer.ringStep(1)
    r.layer.ringStep(-1)
    expect(r.layer.ticks).toBe(0)
  })

  it('leans a vessel toward a pointer within 64 px, at most 4.5 px, and not at all further away', () => {
    const r = rig()
    const n = NODES[4]
    for (let i = 0; i < 30; i++) r.frame(16, { pointer: { x: n.x + 20, y: n.y } })
    const s = r.layer.lean(n.x, n.y)
    expect(s.x).toBeGreaterThan(1)
    expect(s.x).toBeLessThanOrEqual(4.5)
    expect(Math.abs(s.y)).toBeLessThan(1e-9)
    expect(r.layer.lean(n.x + 200, n.y)).toEqual({ x: 0, y: 0 })
    for (let i = 0; i < 30; i++) r.frame(16, { pointer: { x: n.x + 200, y: n.y } })
    expect(Math.hypot(r.layer.lean(n.x, n.y).x, r.layer.lean(n.x, n.y).y)).toBeLessThan(0.01)
    expect(r.sounds).toEqual([])
  })

  it('holds the lean still while a reader drags a selection that did not start on a vessel', () => {
    const r = rig()
    const n = NODES[4]
    expect(r.send('down', 20, 20)).toBe(false)
    for (let i = 0; i < 30; i++) {
      expect(r.send('move', n.x + 20, n.y)).toBe(false)
      r.frame(16, { pointer: { x: n.x + 20, y: n.y } })
    }
    expect(r.layer.lean(n.x, n.y)).toEqual({ x: 0, y: 0 })
    r.send('up', n.x + 20, n.y)
    r.frame(16, { pointer: { x: n.x + 20, y: n.y } })
    expect(r.layer.lean(n.x, n.y).x).toBeGreaterThan(0)
  })
})
