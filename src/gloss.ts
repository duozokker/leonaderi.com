/**
 * Every row says less than it knows. Its second line (.more) is in the page for readers without scripts, for
 * screen readers and for crawlers; with scripts it stays out of sight until the row is asked. Nothing on the
 * sheet moves when it is shown: every block has one fixed place where the line of the row last asked is written
 * ([data-gloss]), and that place keeps its size.
 *
 * In the bottom block it is the slot under the list. In a city it is the tablet (.plaque): on wide windows it
 * stands over the list, paper until a row is first asked, and the figure draws its frame in its own characters
 * (see src/figure/cities.ts); on phones the rows themselves are written on a tablet the figure draws, and the
 * line stands under it, before the picture.
 */
export function initGloss(setHighlight: (scene: string, key: string | null) => void, root: ParentNode = document): void {
  root.querySelectorAll<HTMLElement>('[data-gloss]').forEach((gloss) => slot(gloss, setHighlight))
}

type Row = { el: HTMLElement; more: HTMLElement }

/** A row and its second line: a list item with a .more inside, or a header line followed by a p.more. */
function row(el: HTMLElement): Row | null {
  const inner = el.querySelector<HTMLElement>(':scope > .more')
  if (inner) return { el, more: inner }
  const next = el.nextElementSibling
  return next instanceof HTMLElement && next.classList.contains('more') ? { el, more: next } : null
}

/** A row without a link of its own is reached by the keyboard too. */
function reachable(r: Row): void {
  if (!r.el.querySelector('a[href], button')) r.el.tabIndex = 0
}

function slot(gloss: HTMLElement, setHighlight: (scene: string, key: string | null) => void): void {
  const block = gloss.closest<HTMLElement>('.text')
  const section = block?.closest('section')
  const scene = section?.querySelector<HTMLElement>('[data-scene]')?.dataset.scene
  if (!block || !section || !scene) return
  const candidates = [...block.children, ...block.querySelectorAll('.works > li, .rows > li')]
  const rows = candidates.flatMap((el) => (el instanceof HTMLElement && !el.classList.contains('more') ? (row(el) ?? []) : []))
  if (!rows.length) return

  // on a tablet the words stand in an element of their own
  const tablet = gloss.classList.contains('plaque')
  const line = tablet ? gloss.appendChild(document.createElement('span')) : gloss

  let hovered: Row | null = null
  let focused: Row | null = null
  let tapped: Row | null = null
  let open: Row | null = null
  let written: Row | null = null
  const show = (): void => {
    const r = hovered ?? focused ?? tapped
    if (r === open) return
    open?.el.classList.remove('open')
    open = r
    r?.el.classList.add('open')
    setHighlight(scene, r?.el.dataset.symbol ?? null)
    if (!r || r === written) return
    written = r
    line.textContent = r.more.textContent ?? ''
    if (tablet) gloss.classList.add('asked')
  }
  const rowAt = (target: EventTarget | null): Row | null => {
    if (!(target instanceof Element) || !section.contains(target)) return null
    const label = target.closest<HTMLElement>('.labels [data-symbol]')
    return rows.find((r) => label ? r.el.dataset.symbol === label.dataset.symbol : r.el.contains(target)) ?? null
  }
  rows.forEach(reachable)
  section.addEventListener('pointerover', (e) => {
    if (e.pointerType === 'touch') return
    hovered = rowAt(e.target)
    show()
  })
  section.addEventListener('pointerout', (e) => {
    if (e.pointerType === 'touch') return
    hovered = rowAt(e.relatedTarget)
    show()
  })
  section.addEventListener('focusin', (e) => {
    focused = rowAt(e.target)
    show()
  })
  section.addEventListener('focusout', (e) => {
    focused = rowAt(e.relatedTarget)
    show()
  })
  // A tap: a finger set down and lifted again. (Not the click that follows it: Safari sends none for a tap on
  // words that are not a link, and calls the ones it sends a mouse's.) When the finger scrolls the page instead,
  // the browser cancels the gesture before it lifts.
  let press: number | null = null
  document.addEventListener('pointerdown', (e) => {
    press = e.pointerType === 'touch' && e.isPrimary ? e.pointerId : null
  }, { capture: true, passive: true })
  document.addEventListener('pointercancel', () => {
    press = null
  }, { capture: true, passive: true })
  document.addEventListener('pointerup', (e) => {
    const from = press
    press = null
    if (from === null || e.pointerId !== from) return
    // the tap decides, also over a row that an earlier tap left focused, or pointed at by a mouse that is not there
    hovered = null
    focused = null
    tapped = rowAt(e.target)
    show()
  }, { capture: true, passive: true })

  gloss.hidden = false
}
