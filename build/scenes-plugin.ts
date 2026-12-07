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

function still(s: Still, cell: number, layout: 'wide' | 'narrow', dark: boolean): string {
  const scale = cell / 6
  // drawn for one window size: a wider or narrower box shows its middle
  const left = `left:calc(50% - ${s.w / 2}px)`
  const pre = `<pre class="ascii still ${layout}" aria-hidden="true" style="${left};transform:scale(${scale})">${escapeHtml(s.text)}</pre>`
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
  for (const s of stills) {
    boxes.set(s.id, still(s.wide, s.cell, 'wide', s.dark) + still(s.narrow, s.cell, 'narrow', s.dark))
    wide += `[data-scene="${s.id}"]{--h:${s.height.wide};--cell:${s.cell}}`
    narrow += `[data-scene="${s.id}"]{--h:${s.height.narrow}}`
  }
  return { boxes, style: `<style id="scene-boxes">${wide}@media (max-width: ${NARROW_BELOW - 0.02}px){${narrow}}</style>` }
}

/** Writes the stills and the box heights into the page, before any script runs. */
export function injectScenes(html: string, stills: readonly SceneStill[]): string {
  if (!MARKER.test(html)) return html
  MARKER.lastIndex = 0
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
  return {
    name: 'scene-stills',
    transformIndexHtml: {
      order: 'pre',
      handler(html) {
        return injectScenes(html, loadStills())
      },
    },
  }
}
