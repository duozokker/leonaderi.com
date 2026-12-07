import { afterEach, describe, expect, it, vi } from 'vitest'
import { createStage } from '../src/ascii/stage.ts'
import type { Scene } from '../src/ascii/types.ts'

function fixture(plates?: Scene['plates']) {
  const box = Object.assign(new EventTarget(), {
    clientWidth: 200,
    clientHeight: 300,
    closest: () => null,
    querySelectorAll: () => [],
    classList: { remove: () => {} },
    append: () => {},
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
    contains: (target: EventTarget | null) => target === box,
  })
  const window = new EventTarget()
  const document = Object.assign(new EventTarget(), {
    querySelector: () => box,
    createElement: () => ({
      getContext: () => ({}),
      getBoundingClientRect: () => ({ width: 1200 }),
      remove: () => {},
    }),
    documentElement: Object.assign(new EventTarget(), { classList: { remove: () => {} } }),
  })
  const observers: Intersection[] = []
  class Intersection {
    readonly notify: (entries: { isIntersecting: boolean; target: typeof box }[], observer: Intersection) => void
    readonly options: IntersectionObserverInit

    constructor(
      notify: Intersection['notify'],
      options: IntersectionObserverInit,
    ) {
      this.notify = notify
      this.options = options
      observers.push(this)
    }

    observe() {}
    unobserve() {}
    enter() {
      this.notify([{ isIntersecting: true, target: box }], this)
    }
  }
  class Resize {
    observe() {}
  }
  const frames = vi.fn(() => 1)
  const images: Image[] = []
  class Image {
    src = ''
    onload?: () => void
    constructor() {
      images.push(this)
    }
  }
  vi.stubGlobal('document', document)
  vi.stubGlobal('addEventListener', window.addEventListener.bind(window))
  vi.stubGlobal('matchMedia', () => new EventTarget())
  vi.stubGlobal('IntersectionObserver', Intersection)
  vi.stubGlobal('ResizeObserver', Resize)
  vi.stubGlobal('requestAnimationFrame', frames)
  vi.stubGlobal('Image', Image)
  vi.stubGlobal('innerHeight', 900)
  const clock = vi.fn(() => new Date(5000))
  const input = vi.fn<NonNullable<Scene['input']>>(() => false)
  const mount = vi.fn<NonNullable<Scene['mount']>>()
  const stage = createStage({
    scenes: [{ id: 'test', height: { wide: '300px', narrow: '300px' }, draw() {}, mount, input, plates }],
    clock,
    sun: () => ({ el: 0, az: 0 }),
    isNight: () => false,
    play: () => false,
    narrowBelow: 700,
  })
  function pointer(target: EventTarget, type: string, x: number) {
    const event = Object.assign(new Event(type, { cancelable: true }), {
      pointerId: 1, pointerType: 'mouse', button: 0, clientX: x, clientY: 100,
    })
    target.dispatchEvent(event)
    return event
  }
  return { box, clock, frames, images, input, mount, observers, pointer, stage, window }
}

afterEach(() => vi.unstubAllGlobals())

describe('the scene stage', () => {
  it('mounts each scene once and provides a redraw that waits for visibility', () => {
    const { box, frames, mount, observers } = fixture()
    expect(mount).toHaveBeenCalledExactlyOnceWith(box, expect.any(Function))
    mount.mock.calls[0][1]()
    expect(frames).not.toHaveBeenCalled()
    observers[0].enter()
    expect(frames).toHaveBeenCalledTimes(1)
  })

  it('requests a plate near the viewport and waits for it before scheduling a live frame', () => {
    const { frames, images, observers } = fixture(['city'])
    expect(images).toHaveLength(0)
    const [seen, near] = observers
    expect(near.options.rootMargin).toBe('1350px 0px')
    near.enter()
    expect(images.map((image) => image.src)).toEqual(['/plates/city.png'])
    seen.enter()
    expect(frames).not.toHaveBeenCalled()
    images[0].onload?.()
    expect(frames).toHaveBeenCalledTimes(1)
  })

  it('passes through event timestamps and leaves outside moves of an unclaimed press to the browser', () => {
    const { box, input, pointer, window } = fixture()
    const down = pointer(box, 'pointerdown', 100)
    const outside = pointer(window, 'pointermove', 220)
    const back = pointer(box, 'pointermove', 100)
    const up = pointer(window, 'pointerup', 100)
    pointer(window, 'pointermove', 220)
    expect(input.mock.calls.map(([e]) => [e.type, e.x, e.time])).toEqual([
      ['down', 100, down.timeStamp],
      ['move', 220, outside.timeStamp],
      ['move', 100, back.timeStamp],
      ['up', 100, up.timeStamp],
    ])
    expect(outside.defaultPrevented).toBe(false)
  })

  it('holds scene time and its current date across input while still', () => {
    const { box, clock, input, pointer, stage } = fixture()
    stage.setStill(true)
    pointer(box, 'pointermove', 100)
    clock.mockReturnValue(new Date(8000))
    pointer(box, 'pointermove', 100)
    const dates = input.mock.calls.map(([, env]) => [env.date.getTime(), env.second, env.t])
    expect(dates).toEqual([[5000, 5, expect.any(Number)], dates[0]])
    stage.setStill(false)
    pointer(box, 'pointermove', 100)
    expect(input.mock.lastCall?.[1].date.getTime()).toBe(8000)
  })
})
