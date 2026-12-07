/**
 * Some rows say less than they know. Their second line (.more) is in the page for readers without scripts,
 * for screen readers and for crawlers; with scripts it stays out of sight until the row is pointed at, focused
 * or tapped, and is then written into the one slot under the list ([data-gloss]). The slot keeps its height, so
 * nothing on the sheet moves, and it keeps the last line until another row is asked.
 */
export function initGloss(root: ParentNode = document): void {
  root.querySelectorAll<HTMLElement>('[data-gloss]').forEach((slot) => {
    const block = slot.closest<HTMLElement>('.text')
    if (!block) return
    const rows = [...block.querySelectorAll<HTMLElement>('.rows > li, .works > li')]
    if (!rows.some((row) => row.querySelector('.more'))) return

    let open: HTMLElement | null = null
    const show = (row: HTMLElement): void => {
      if (row === open) return
      open?.classList.remove('open')
      const more = row.querySelector('.more')?.textContent ?? ''
      open = more ? row : null
      open?.classList.add('open')
      slot.textContent = more
    }

    for (const row of rows) {
      row.addEventListener('pointerenter', (e) => {
        if (e.pointerType !== 'touch') show(row)
      })
      row.addEventListener('focusin', () => show(row))
      row.addEventListener('click', () => show(row))
    }

    slot.hidden = false
    block.classList.add('glossed')
  })
}
