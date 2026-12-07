import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import type { Plugin } from 'vite'
import { escapeHtml } from '../src/ascii/labels.ts'
import { NARROW_BELOW } from '../src/ascii/render.ts'
import type { SceneStill, Still } from './stills.ts'

export const MARKER = /<!--\s*scene:([a-z0-9-]+)\s*-->/g

/** Runs build/stills.ts in a fresh Node process (Node 24 runs TypeScript as is) and reads its JSON. */
export function loadStills(): SceneStill[] {
  const out = execFileSync(process.execPath, [resolve(import.meta.dirname, 'stills.ts')], {
    cwd: resolve(import.meta.dirname, '..'),
    maxBuffer: 256 * 1024 * 1024,
    encoding: 'utf8',
  })
  return JSON.parse(out) as SceneStill[]
}

/** A block of a still's rows with the blank columns left of it cut away: where it starts, and its lines. */
export type Piece = { readonly row: number; readonly col: number; readonly lines: readonly string[] }

/** Rows are looked at in bands of this many; a band joins the piece before it unless a piece of its own is cheaper. */
const BAND = 8
/** About what the markup of one more piece costs, in characters. */
const PIECE_COST = 120

/**
 * Cuts a still into pieces that leave out its empty paper: blank bands of rows vanish, and the blank columns
 * left of what remains are not written. A long stretch with nothing on it but the trunk costs a few
 * characters a row instead of hundreds.
 */
export function pieces(text: string): Piece[] {
  const rows = text.split('\n')
  const spans: { row: number; count: number; col: number }[] = []
  for (let row = 0; row < rows.length; row += BAND) {
    let col = Infinity
    for (const line of rows.slice(row, row + BAND)) {
      if (line.trim() === '') continue
      col = Math.min(col, line.length - line.trimStart().length)
    }
    if (col === Infinity) continue
    const count = Math.min(BAND, rows.length - row)
    const last = spans[spans.length - 1]
    if (last && last.row + last.count === row) {
      // Joined, both start at the leftmost of the two: every row of the other one gains blanks.
      const left = Math.min(last.col, col)
      if ((last.col - left) * last.count + (col - left) * count <= PIECE_COST) {
        last.count += count
        last.col = left
        continue
      }
    }
    spans.push({ row, count, col })
  }
  return spans.map(({ row, count, col }) => ({ row, col, lines: rows.slice(row, row + count).map((line) => line.slice(col)) }))
}

function still(s: Still, cell: number, layout: 'wide' | 'narrow' | 'compact', dark: boolean): string {
  const scale = cell / 6
  // drawn for one window size: a wider or narrower box shows its middle
  const left = `left:calc(50% - ${s.w / 2}px)`
  const pre = pieces(s.text)
    .map((piece) => {
      const at = piece.col || piece.row ? `left:calc(50% - ${s.w / 2 - piece.col * cell}px);top:${piece.row * cell * 2}px` : left
      return `<pre class="ascii still ${layout}" aria-hidden="true" style="${at};transform:scale(${scale})">${escapeHtml(piece.lines.join('\n'))}</pre>`
    })
    .join('')
  const labels = s.labels ? `<div class="labels still ${layout}" aria-hidden="true" style="${left};width:${s.w}px">${s.labels}</div>` : ''
  const veil = s.veil
    ? `<img class="veil still ${layout}" alt="" src="${s.veil}" style="${left};width:${s.cols * cell}px;height:${s.rows * cell * 2}px;mix-blend-mode:${dark ? 'darken' : 'lighten'}">`
    : ''
  return pre + labels + veil
}

/** The figure boxes' contents (stills) and their heights, as markup for the page. */
export function sceneMarkup(stills: readonly SceneStill[]): { boxes: Map<string, string>; style: string } {
  const boxes = new Map<string, string>()
  let wide = ''
  let narrow = ''
  // Heights that ask for round(): browsers without it get the length unrounded, the others the rounded one.
  let rounded = ''
  for (const s of stills) {
    const compact = s.compact ? still(s.compact, s.cell, 'compact', s.dark) : ''
    boxes.set(s.id, still(s.wide, s.cell, 'wide', s.dark) + still(s.narrow, s.cell, 'narrow', s.dark) + compact)
    wide += `[data-scene="${s.id}"]{--h:${s.height.wide};--cell:${s.cell}}`
    const plain = unrounded(s.height.narrow)
    narrow += `[data-scene="${s.id}"]{--h:${plain ?? s.height.narrow}}`
    if (plain) rounded += `[data-scene="${s.id}"]{--h:${s.height.narrow}}`
  }
  const snapped = rounded ? `@supports (height: round(down, 1px, 1px)){${rounded}}` : ''
  return { boxes, style: `<style id="scene-boxes">${wide}@media (max-width: ${NARROW_BELOW - 0.02}px){${narrow}${snapped}}</style>` }
}

/** For a height of the form `round(down, <length>, <step>)`: the length alone. */
export function unrounded(height: string): string | null {
  const m = /^round\(\s*down\s*,(.+),[^,()]+\)$/s.exec(height.trim())
  return m ? m[1].trim() : null
}

const marker = (id: string): RegExp => new RegExp(`<!--\\s*scene:${id}\\s*-->`)

/**
 * A scene the page has no box for gets a section of its own, after the section of the scene before it:
 * the long ways between the cities are paper, and the page's source does not have to know them.
 */
function withSections(html: string, stills: readonly SceneStill[]): string {
  let out = html
  for (let i = 1; i < stills.length; i++) {
    const id = stills[i].id
    if (marker(id).test(out)) continue
    const before = marker(stills[i - 1].id).exec(out)
    const end = before ? out.indexOf('</section>', before.index) : -1
    if (end < 0) continue
    const at = end + '</section>'.length
    out = `${out.slice(0, at)}\n\n    <section class="scene way" aria-hidden="true">\n      <div class="fig" data-scene="${id}"><!-- scene:${id} --></div>\n    </section>${out.slice(at)}`
  }
  return out
}

/** Writes the stills and the box heights into the page, before any script runs. */
export function injectScenes(source: string, stills: readonly SceneStill[]): string {
  if (!MARKER.test(source)) return source
  MARKER.lastIndex = 0
  const html = withSections(source, stills)
  const { boxes, style } = sceneMarkup(stills)
  return html
    .replace(MARKER, (_, id: string) => {
      const box = boxes.get(id)
      if (box === undefined) throw new Error(`index.html has a box for the scene "${id}", but src/figure has no such scene`)
      return box
    })
    .replace('</head>', `  ${style}\n</head>`)
}

export function scenesPlugin(): Plugin {
  let building = false
  return {
    name: 'scene-stills',
    enforce: 'pre',
    configResolved(config) {
      building = config.command === 'build'
    },
    transform(code, id) {
      if (!building || id !== resolve(import.meta.dirname, '../src/figure/now.ts')) return
      const source = "new URL('../circuit/index.ts', import.meta.url).href"
      const circuit = resolve(import.meta.dirname, '../src/circuit/index.ts')
      if (!code.includes(source)) this.error('Missing circuit entry URL in now.ts')
      // Emit a lazy entry whose URL the browser can alter after a failed module request.
      const ref = this.emitFile({ type: 'chunk', id: circuit, name: 'circuit', preserveSignature: 'strict' })
      return code.replace(source, `import.meta.ROLLUP_FILE_URL_${ref}`)
    },
    transformIndexHtml: {
      order: 'pre',
      handler(html) {
        return injectScenes(html, loadStills())
      },
    },
  }
}
