import type { Label } from './types.ts'

/**
 * A scene's labels as markup: straight labels are spans, labels along a circle are one inline SVG with
 * text on paths. The same function runs at build time (the still in the HTML) and in the page.
 */

export const LABEL_SIZE = 9
export const LABEL_WEIGHT = 600
export const LABEL_SPACING = 1.4
/** JetBrains Mono advances 0.6 em. */
const ADVANCE = 0.6

export function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

const num = (n: number): string => String(Math.round(n * 100) / 100)

function common(label: Label, highlight: string | null): { cls: string; attrs: string } {
  const cls = [label.tone === 'grey' ? 'grey' : '', label.symbol ? 'sym' : '', label.symbol && label.symbol === highlight ? 'on' : '']
    .filter(Boolean)
    .join(' ')
  return { cls, attrs: label.symbol ? ` data-symbol="${escapeHtml(label.symbol)}"` : '' }
}

/**
 * `prefix` makes the ids of the circle paths unique on the page (scene id and layout).
 * `highlight` is the symbol being pointed at: its labels get the class "on".
 */
export function labelsMarkup(labels: readonly Label[], w: number, h: number, prefix: string, highlight: string | null = null): string {
  let spans = ''
  let defs = ''
  let texts = ''
  labels.forEach((label, i) => {
    const size = label.size ?? LABEL_SIZE
    const weight = label.weight ?? LABEL_WEIGHT
    const spacing = label.spacing ?? LABEL_SPACING
    const { cls, attrs } = common(label, highlight)
    const text = escapeHtml(label.text)
    const font = `font-size:${num(size)}px;font-weight:${weight};letter-spacing:${num(spacing)}px`
    if ('arc' in label) {
      const { cx, cy, r, from } = label.arc
      const span = (label.text.length * (size * ADVANCE + spacing) - spacing) / r
      const mid = from + span / 2
      // Text on the lower part of a circle runs the other way round, so it is never upside down.
      const flip = Math.sin(mid) > 0.35
      const a0 = flip ? from + span : from
      const a1 = flip ? from + span - Math.PI * 1.98 : from + Math.PI * 1.98
      const sweep = flip ? 0 : 1
      const p = (a: number): string => `${num(cx + Math.cos(a) * r)} ${num(cy + Math.sin(a) * r)}`
      const half = (a0 + a1) / 2
      const id = `${prefix}-${i}`
      defs += `<path id="${id}" d="M${p(a0)}A${num(r)} ${num(r)} 0 0 ${sweep} ${p(half)}A${num(r)} ${num(r)} 0 0 ${sweep} ${p(a1)}"/>`
      texts += `<text${cls ? ` class="${cls}"` : ''}${attrs} style="${font}" dominant-baseline="central"><textPath href="#${id}">${text}</textPath></text>`
    } else {
      const align = label.align ?? 'start'
      // letter-spacing also follows the last letter: take it back, so "middle" is the middle of the letters
      const shift = align === 'middle' ? `calc(-50% + ${num(spacing / 2)}px)` : align === 'end' ? `calc(-100% + ${num(spacing)}px)` : '0'
      const rotate = label.rotate ? ` rotate(${num(label.rotate)}rad)` : ''
      const style = `left:${num(label.x)}px;top:${num(label.y)}px;${font};transform:translate(${shift},-50%)${rotate};transform-origin:${align === 'middle' ? '50%' : align === 'end' ? '100%' : '0'} 50%`
      spans += `<span class="lb${cls ? ` ${cls}` : ''}"${attrs} style="${style}">${text}</span>`
    }
  })
  const svg = texts ? `<svg class="arcs" width="${num(w)}" height="${num(h)}" viewBox="0 0 ${num(w)} ${num(h)}"><defs>${defs}</defs>${texts}</svg>` : ''
  return svg + spans
}
