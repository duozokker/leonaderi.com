/**
 * Every row says less than it knows. Its second line (.more) is in the page for readers without scripts, for
 * screen readers and for crawlers; with scripts it stays out of sight until the row is asked. Nothing on the
 * sheet moves when it is shown: every block has one fixed place where the line of the row last asked is written
 * ([data-gloss]), and that place keeps its size.
 *
 * In the bottom block it is the slot under the list. In a city it is the tablet over the list (.plaque): paper
 * until a row is first asked. On wide windows the figure draws the tablet's frame in its own characters (see
 * src/figure/cities.ts); on phones, where the text does not lie over the figure, the frame is set here, in the
 * same characters.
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

  // on a tablet the words stand in an element of their own, so that a frame can stand beside them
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
    if (tablet && !gloss.classList.contains('asked')) {
      gloss.classList.add('asked')
      frame(gloss)
    }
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
  // The browser emits a click for a completed tap. A scrolling gesture is cancelled before then.
  document.addEventListener('click', (e) => {
    if (!(e instanceof PointerEvent) || e.pointerType !== 'touch') return
    tapped = rowAt(e.target)
    show()
  })

  gloss.hidden = false
}

/** Width and height of a character of the figure, in pixels. */
const CELL = { w: 3, h: 6 }

/**
 * The frame of a tablet where the figure cannot draw it (phones), in the figure's characters. It is set once
 * the tablet is asked, and again when its size changes.
 */
function frame(tablet: HTMLElement): void {
  const pre = document.createElement('pre')
  pre.className = 'frame'
  pre.setAttribute('aria-hidden', 'true')
  tablet.prepend(pre)
  let size = ''
  const set = (): void => {
    const cols = Math.floor(tablet.clientWidth / CELL.w)
    const rows = Math.floor(tablet.clientHeight / CELL.h)
    if (`${cols}x${rows}` === size || cols < 12 || rows < 8) return
    size = `${cols}x${rows}`
    pre.textContent = frameText(cols, rows)
  }
  set()
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(set).observe(tablet)
}

/**
 * The characters of a frame `cols` wide and `rows` high: what the figure's tablet comes out as (drawTablet in
 * src/figure/cities.ts), a bold rule with a step at each corner and a fine rule inside it.
 */
export function frameText(cols: number, rows: number): string {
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
