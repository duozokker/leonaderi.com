/**
 * Build-time markup for the far end of the page: the dusk band, a still frame of the galaxy for
 * visitors without JavaScript, the constellation figures, and the rocket (the artist's drawing
 * from art/rocket-*.txt, or a small stand-in while it does not exist).
 *
 * Markers in index.html: `<!-- dusk -->` and `<!-- sky:NAME -->`.
 */
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { CONSTELLATIONS, ROCKET_FLAMES, ROCKET_NARROW, ROCKET_WIDE, figure, galaxyShape, stillFrame } from '../src/sky-field.ts'
import { duskHtml, makeDusk } from './dusk.ts'

const ART_DIR = resolve(import.meta.dirname, '../art')
const NOT_ASCII = /[^\x20-\x7E\n]/

/** Columns and rows of the band and the still frames: wider than any window, clipped by it. */
export const DUSK_SIZE = { cols: 560, rows: 96 }
export const STILL_WIDE = { cols: 440, rows: 168, cw: 4.8, ch: 10 }
export const STILL_NARROW = { cols: 120, rows: 204, cw: 3.6, ch: 7.5 }

function escape(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function art(name: string, fallback: readonly string[]): string {
  const file = resolve(ART_DIR, `${name}.txt`)
  if (!existsSync(file)) return fallback.join('\n')
  const text = readFileSync(file, 'utf8')
  if (NOT_ASCII.test(text)) throw new Error(`art/${name}.txt contains a character outside printable ASCII`)
  return text
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .replace(/\n+$/, '')
}

function still(size: { cols: number; rows: number; cw: number; ch: number }): string {
  const rows = stillFrame(galaxyShape(size.cols, size.rows, size.cw, size.ch))
  // Trailing spaces are dropped; the pre is as wide as its widest row, so pad that one row.
  const lines = rows.map((row) => row.trimEnd())
  lines[0] = rows[0]
  return lines.join('\n')
}

/** The text that replaces `<!-- sky:NAME -->`. */
export function skyMarkup(name: string): string {
  if (name === 'still-wide') return escape(still(STILL_WIDE))
  if (name === 'still-narrow') return escape(still(STILL_NARROW))
  if (name.startsWith('figure:')) {
    const c = CONSTELLATIONS.find((item) => item.word === name.slice(7))
    if (!c) throw new Error(`No constellation called ${name.slice(7)}`)
    const f = figure(c)
    return `<span class="stars">${escape(f.stars.join('\n'))}</span><span class="lines">${escape(f.lines.join('\n'))}</span>`
  }
  if (name === 'rocket-wide') return escape(art(name, ROCKET_WIDE))
  if (name === 'rocket-narrow') return escape(art(name, ROCKET_NARROW))
  const flame = /^rocket-flame-([1-3])$/.exec(name)
  if (flame) return escape(art(name, ROCKET_FLAMES[Number(flame[1]) - 1]))
  throw new Error(`Unknown sky marker: ${name}`)
}

/** Replaces the dusk and sky markers in a page. */
export function inlineSky(html: string): string {
  return html
    .replace(/<!--\s*dusk\s*-->/g, () => duskHtml(makeDusk(DUSK_SIZE.cols, DUSK_SIZE.rows)))
    .replace(/<!--\s*sky:([a-z0-9:-]+)\s*-->/g, (_, name: string) => skyMarkup(name))
}
