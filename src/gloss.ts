/**
 * Every row says less than it knows. Its second line (.more) is in the page for readers without scripts, for
 * screen readers and for crawlers; with scripts it stays out of sight until the row is asked. Nothing on the
 * sheet moves when it is shown.
 *
 * In the city lists (.rows) the line is laid on the sheet as a slip of paper: next to the pointer while the
 * pointer (mouse, pen) is over the row, following it; under the row while the keyboard's focus is in it, or
 * after a tap. One slip serves the whole page.
 *
 * In the bottom block the line of a product, or of one of the three header lines, is written into the one slot
 * under the list ([data-gloss]), which keeps its height and the last line until another row is asked.
 */
export function initGloss(root: ParentNode = document): void {
  const lists = [...root.querySelectorAll<HTMLElement>('ul.rows')]
  const rows = lists.flatMap((list) => [...list.children].flatMap((el) => (el instanceof HTMLElement ? (row(el) ?? []) : [])))
  if (rows.length) slip(rows)
  root.querySelectorAll<HTMLElement>('[data-gloss]').forEach(slot)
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

const OFFSET_X = 16
const OFFSET_Y = 20
const MARGIN = 8
const GUTTER = 16

function slip(rows: Row[]): void {
  const paper = document.createElement('div')
  paper.className = 'slip'
  paper.setAttribute('aria-hidden', 'true') // the line is read in place, in its row
  paper.hidden = true
  document.body.append(paper)

  let shown: Row | null = null
  let anchored = false

  const place = (x: number, y: number): void => {
    paper.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`
  }

  const show = (r: Row): void => {
    if (shown !== r) {
      shown?.el.classList.remove('open')
      shown = r
      r.el.classList.add('open')
      paper.textContent = r.more.textContent ?? ''
    }
    paper.hidden = false
  }

  const hide = (): void => {
    shown?.el.classList.remove('open')
    shown = null
    anchored = false
    paper.hidden = true
  }

  // beside the pointer: right of it and below, or left of it and above where the window ends
  const follow = (e: PointerEvent): void => {
    const w = paper.offsetWidth
    const h = paper.offsetHeight
    let x = e.clientX + OFFSET_X
    let y = e.clientY + OFFSET_Y
    if (x + w > innerWidth - MARGIN) x = e.clientX - OFFSET_X - w
    if (y + h > innerHeight - MARGIN) y = e.clientY - OFFSET_Y - h
    place(Math.max(MARGIN, x), Math.max(MARGIN, y))
  }

  // under the row's text, left-aligned with it, or above the row where the window ends
  const anchor = (): void => {
    if (!shown) return
    const text = shown.el.querySelector(':scope > :not(.when):not(.more)') ?? shown.el
    const t = text.getBoundingClientRect()
    const r = shown.el.getBoundingClientRect()
    const h = paper.offsetHeight
    // clear of the focus ring, and inside the page's gutter where the window is narrow
    let y = r.bottom + 8
    if (y + h > innerHeight - MARGIN) y = r.top - 8 - h
    place(Math.max(GUTTER, Math.min(t.left, innerWidth - GUTTER - paper.offsetWidth)), y)
  }

  const pin = (r: Row): void => {
    show(r)
    anchored = true
    anchor()
  }

  for (const r of rows) {
    reachable(r)
    r.el.addEventListener('pointerenter', (e) => {
      if (e.pointerType === 'touch') return
      anchored = false
      show(r)
      follow(e)
    })
    r.el.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch' || anchored) return
      if (shown !== r) show(r)
      follow(e)
    })
    r.el.addEventListener('pointerleave', (e) => {
      if (e.pointerType !== 'touch' && shown === r && !anchored) hide()
    })
    // the keyboard's focus, not the focus a click leaves behind
    r.el.addEventListener('focusin', (e) => {
      if ((e.target as Element).matches(':focus-visible')) pin(r)
    })
    r.el.addEventListener('focusout', (e) => {
      if (anchored && shown === r && !r.el.contains(e.relatedTarget as Node | null)) hide()
    })
  }

  // a tap on a row lays its slip under it; a tap anywhere else takes it away (a link still goes where it goes)
  document.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch') return
    const el = (e.target as Element).closest<HTMLElement>('.rows > li')
    const r = el ? rows.find((x) => x.el === el) : undefined
    if (r) pin(r)
    else if (shown) hide()
  })
  addEventListener('scroll', () => anchored && anchor(), { passive: true })
  addEventListener('resize', () => anchored && anchor())

  for (const list of new Set(rows.map((r) => r.el.closest('.text')))) list?.classList.add('glossed')
}

function slot(gloss: HTMLElement): void {
  const block = gloss.closest<HTMLElement>('.text')
  if (!block) return
  const candidates = [...block.children, ...block.querySelectorAll('.works > li')]
  const rows = candidates.flatMap((el) => (el instanceof HTMLElement && !el.classList.contains('more') ? (row(el) ?? []) : []))
  if (!rows.length) return

  let open: Row | null = null
  const ask = (r: Row): void => {
    if (r === open) return
    open?.el.classList.remove('open')
    open = r
    r.el.classList.add('open')
    gloss.textContent = r.more.textContent ?? ''
  }
  for (const r of rows) {
    reachable(r)
    r.el.addEventListener('pointerenter', (e) => {
      if (e.pointerType !== 'touch') ask(r)
    })
    r.el.addEventListener('focusin', () => ask(r))
    r.el.addEventListener('click', () => ask(r))
  }

  gloss.hidden = false
  block.classList.add('glossed')
}
