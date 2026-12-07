import { afterEach, describe, expect, it, vi } from 'vitest'
import { initGloss } from '../src/gloss.ts'

class Pointer extends Event {
  readonly pointerType: string
  readonly pointerId = 1
  readonly isPrimary = true
  constructor(type: string, pointerType: string) {
    super(type)
    this.pointerType = pointerType
  }
}

class Classes extends Set<string> {
  contains(token: string): boolean {
    return this.has(token)
  }
  remove(token: string): void {
    this.delete(token)
  }
}

class ElementStub extends EventTarget {
  readonly selector: string
  readonly children: ElementStub[] = []
  readonly dataset: { scene?: string; symbol?: string } = {}
  readonly classList = new Classes()
  textContent = ''
  hidden = false
  parent?: ElementStub

  constructor(selector: string, parent?: ElementStub) {
    super()
    this.selector = selector
    this.parent = parent
    parent?.children.push(this)
  }

  closest(selector: string): ElementStub | null {
    return selector === this.selector ? this : (this.parent?.closest(selector) ?? null)
  }

  contains(target: ElementStub): boolean {
    return target === this || this.children.some((child) => child.contains(target))
  }

  querySelector(selector: string): ElementStub | null {
    return this.children.find((child) => child.selector === selector) ?? null
  }

  querySelectorAll(selector: string): ElementStub[] {
    return this.children.filter((child) => child.selector === selector)
  }
}

function setup() {
  const section = new ElementStub('section')
  const box = new ElementStub('[data-scene]', section)
  box.dataset.scene = 'berlin'
  const text = new ElementStub('.text', section)
  const first = new ElementStub('li', text)
  const second = new ElementStub('li', text)
  first.dataset.symbol = 'first'
  second.dataset.symbol = 'second'
  new ElementStub(':scope > .more', first).textContent = 'first line'
  new ElementStub(':scope > .more', second).textContent = 'second line'
  const gloss = new ElementStub('[data-gloss]', text)
  const document = Object.assign(new EventTarget(), { querySelectorAll: () => [gloss] })
  vi.stubGlobal('document', document)
  vi.stubGlobal('Element', ElementStub)
  vi.stubGlobal('HTMLElement', ElementStub)
  vi.stubGlobal('PointerEvent', Pointer)
  // The actual DOM bubbles these events to the listener. Supply the original target in the fixture.
  function dispatch(receiver: EventTarget, target: ElementStub, event: Event, relatedTarget?: ElementStub): void {
    Object.defineProperties(event, {
      target: { value: target },
      relatedTarget: { value: relatedTarget ?? null },
    })
    receiver.dispatchEvent(event)
  }
  const highlight = vi.fn()
  initGloss(highlight)
  return { dispatch, document, first, gloss, highlight, second, section }
}

afterEach(() => vi.unstubAllGlobals())

describe('row selection and inscriptions', () => {
  it('restores a focused row when hover ends and leaves the last inscription when focus moves away', () => {
    const { dispatch, first, gloss, highlight, second, section } = setup()
    dispatch(section, first, new Event('focusin'))
    dispatch(section, second, new Pointer('pointerover', 'mouse'))
    expect(highlight).toHaveBeenLastCalledWith('berlin', 'second')
    expect(gloss.textContent).toBe('second line')
    dispatch(section, second, new Pointer('pointerout', 'mouse'))
    expect(highlight).toHaveBeenLastCalledWith('berlin', 'first')
    expect(gloss.textContent).toBe('first line')
    dispatch(section, first, new Event('focusout'))
    expect(highlight).toHaveBeenLastCalledWith('berlin', null)
    expect(gloss.textContent).toBe('first line')
  })

  it('changes the selected row on a completed tap, and holds it through a swipe that the browser takes for scrolling', () => {
    const { dispatch, document, first, gloss, highlight, second, section } = setup()
    const tap = (target: typeof first): void => {
      dispatch(document, target, new Pointer('pointerdown', 'touch'))
      dispatch(document, target, new Pointer('pointerup', 'touch'))
    }
    tap(first)
    expect(highlight).toHaveBeenCalledExactlyOnceWith('berlin', 'first')
    expect(gloss.textContent).toBe('first line')
    // a finger does not point
    dispatch(section, second, new Pointer('pointerover', 'touch'))
    // a scroll: the browser cancels the gesture
    dispatch(document, second, new Pointer('pointerdown', 'touch'))
    dispatch(document, second, new Pointer('pointercancel', 'touch'))
    dispatch(document, second, new Pointer('pointerup', 'touch'))
    expect(highlight).toHaveBeenCalledExactlyOnceWith('berlin', 'first')
    expect(gloss.textContent).toBe('first line')
    tap(second)
    expect(highlight).toHaveBeenLastCalledWith('berlin', 'second')
    expect(gloss.textContent).toBe('second line')
  })

  it('asks nothing on a mouse\'s click, lets a tap decide over the focus an earlier tap left, and lets go on a tap on the paper', () => {
    const { dispatch, document, first, gloss, highlight, second, section } = setup()
    const tap = (target: typeof first): void => {
      dispatch(document, target, new Pointer('pointerdown', 'touch'))
      dispatch(document, target, new Pointer('pointerup', 'touch'))
    }
    dispatch(document, first, new Pointer('pointerdown', 'mouse'))
    dispatch(document, first, new Pointer('pointerup', 'mouse'))
    dispatch(document, first, new Pointer('click', 'mouse'))
    expect(highlight).not.toHaveBeenCalled()
    // the first row takes the focus its tap gives it, and keeps it where a tap elsewhere does not blur (Safari)
    dispatch(section, first, new Event('focusin'))
    tap(first)
    expect(highlight).toHaveBeenLastCalledWith('berlin', 'first')
    tap(second)
    expect(highlight).toHaveBeenLastCalledWith('berlin', 'second')
    expect(gloss.textContent).toBe('second line')
    tap(document as unknown as typeof first)
    expect(highlight).toHaveBeenLastCalledWith('berlin', null)
    expect(gloss.textContent).toBe('second line')
  })
})
