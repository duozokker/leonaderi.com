/**
 * On a phone the rows of a city are written on a tablet that the figure draws for type of the size the page sets
 * (STRIP in src/figure/sheet.ts). A reader's browser may set its type larger than that (a minimum font size), or
 * in another font: then the rows are not the rows the tablet was drawn for. The page does not pretend: it gives
 * the composition up for the plain order it has without scripts, the text over the figure and every second line
 * under its row (`plain` on the root element; the block for phones in style.css).
 *
 * Measured once the fonts are there and when the window's width changes. Never on scroll.
 */
import { NARROW_BELOW } from './ascii/render.ts'
import { type CityId, STRIP, STRIP_ROWS, stripType } from './figure/sheet.ts'

const CITIES: readonly CityId[] = ['mainz', 'darmstadt', 'berlin']

/** What the page measures of a city's list: its height, and the width of the column of the years. */
export type Measured = { readonly list: number; readonly years: number }

/** Whether a city's list, as laid out, is the one its tablet was drawn for on a strip `w` wide. */
export function fitsTablet(id: CityId, w: number, measured: Measured): boolean {
  const { size, line } = stripType(w)
  const { rows, lines } = STRIP_ROWS[id]
  // ten characters for the years, each six tenths of the type's size wide
  return Math.abs(measured.list - (lines + (rows - 1) / 3) * line) <= 1.5 && Math.abs(measured.years - 10 * 0.6 * size) <= 1
}

export function initFit(root: HTMLElement = document.documentElement): void {
  const narrow = matchMedia(`(max-width: ${NARROW_BELOW - 0.02}px)`)
  let width = -1
  const check = (): void => {
    width = root.clientWidth
    const was = root.classList.contains('plain')
    // the section at the top of the window keeps its place if the page changes under it
    const held = [...document.querySelectorAll<HTMLElement>('main > section')].find((section) => section.getBoundingClientRect().bottom > 0)
    const top = held?.getBoundingClientRect().top ?? 0
    root.classList.remove('plain')
    let plain = false
    if (narrow.matches) {
      const strip = Math.min(width, STRIP.max)
      for (const id of CITIES) {
        const list = document.querySelector<HTMLElement>(`#${id} .rows`)
        const years = list?.querySelector<HTMLElement>('.when')
        if (!list || !years) continue
        if (!fitsTablet(id, strip, { list: list.getBoundingClientRect().height, years: years.getBoundingClientRect().width })) plain = true
      }
    }
    root.classList.toggle('plain', plain)
    if (plain !== was && held) scrollBy(0, held.getBoundingClientRect().top - top)
  }
  void document.fonts.ready.then(() => {
    check()
    addEventListener('resize', () => {
      if (root.clientWidth !== width) check()
    }, { passive: true })
  })
}
