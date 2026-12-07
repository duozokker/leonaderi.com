/**
 * The contract between the renderer (src/ascii) and the drawings (src/figure).
 *
 * A scene draws black ink on white into a canvas whose coordinates are CSS pixels of its own box.
 * The renderer turns that canvas into rows of characters (two tone samples per cell), puts them into
 * a real, selectable <pre>, and lays the scene's labels over it as real text.
 */

/** Sun over Berlin. Radians. `az` runs clockwise from north; `el` is negative below the horizon. */
export type Sun = { readonly el: number; readonly az: number }

export type Point = { readonly x: number; readonly y: number }

export type Env = {
  /** Size of the scene's box in CSS pixels. */
  readonly w: number
  readonly h: number
  /** Width of one character cell in CSS pixels; a cell is twice as tall as it is wide. */
  readonly cell: number
  /** True on phone-sized windows: scenes compose themselves differently, they do not just shrink. */
  readonly narrow: boolean
  /** Where this scene's box starts inside the whole figure, and the height of the whole figure. */
  readonly pageTop: number
  readonly pageHeight: number
  /** The moment being drawn. `second` is whole seconds since the epoch. */
  readonly date: Date
  readonly second: number
  /** Seconds as a float for continuous motion. Does not advance when `still` is true. */
  readonly t: number
  readonly sun: Sun
  /** True when the sun is below the horizon in Berlin: the paper is dark and the pointer is a lamp. */
  readonly night: boolean
  /** Pointer in scene coordinates, or null when it is elsewhere. */
  readonly pointer: Point | null
  /** Symbol of the row the visitor points at in the text (for example "Sb"), or null. */
  readonly highlight: string | null
  /** Loaded plates by name. A plate that has not arrived yet is undefined: draw without it. */
  readonly plates: Readonly<Record<string, CanvasImageSource | undefined>>
  /** True for the build-time still, for reduced motion and when motion is switched off. */
  readonly still: boolean
  /**
   * Height of the water that lies over the whole figure at a point of this scene (about -1..1, 0 when calm).
   * The renderer already bends the characters by it; a scene may use it too (the Rhine). Absent in the still.
   */
  readonly wave?: (x: number, y: number) => number
}

/** A piece of real text laid over the characters: selectable, crisp, in the page's one typeface. */
export type Label = {
  readonly text: string
  /** Font size in CSS pixels (default 9) and weight (default 600). */
  readonly size?: number
  readonly weight?: number
  /** Extra space between letters in CSS pixels (default 1.4). */
  readonly spacing?: number
  readonly tone?: 'ink' | 'grey'
  /** Symbol this label belongs to, so the renderer can mark it when the matching row is pointed at. */
  readonly symbol?: string
} & (
  /** `x`, `y`: the anchor, at the vertical middle of the letters; `rotate` in radians, clockwise, about the anchor. */
  | { readonly x: number; readonly y: number; readonly align?: 'start' | 'middle' | 'end'; readonly rotate?: number }
  /** Text set along a circle, starting at angle `from` (radians, 0 = east, clockwise). */
  | { readonly arc: { readonly cx: number; readonly cy: number; readonly r: number; readonly from: number } }
)

/**
 * Pointer input in scene coordinates. 'cancel' ends a gesture the browser took away (a scroll began, the
 * pointer was lost). `pointerType` tells a finger from a mouse or a pen.
 */
export type PointerInput = {
  readonly type: 'down' | 'move' | 'up' | 'cancel'
  readonly x: number
  readonly y: number
  readonly pointerType?: 'mouse' | 'touch' | 'pen'
}

export type Scene = {
  readonly id: string
  /** Names of the plates this scene samples (files in public/plates, without extension). */
  readonly plates?: readonly string[]
  /**
   * Width of this scene's character cells in CSS pixels (default 3). At 5 the characters are large enough to be
   * read as words; `env.cell` carries the value in use.
   */
  readonly cell?: number
  /** Always dark, whatever the hour (the sky). */
  readonly dark?: boolean
  /** Redraws per second while the scene is on screen. 0 (default): redraw once a second and on input. */
  readonly fps?: number
  /**
   * Height of the scene's box as CSS lengths (for example `max(100svh, 760px)`), for wide and for narrow windows.
   * They are written into the page at build time, so the box has its final size before any script runs.
   */
  readonly height: { readonly wide: string; readonly narrow: string }
  /** Draws the scene: black on white, `rgba(0,0,0,a)` for tone. Must be a pure function of `env` and scene state. */
  draw(g: CanvasRenderingContext2D, env: Env): void
  /**
   * After the tone has become characters, a scene may replace characters, for example to set fragments of words
   * into the dark areas. Mutate `rows` in place and keep every row's length. Printable ASCII only.
   */
  rewrite?(rows: string[], env: Env): void
  /**
   * Draws how strongly each place is dimmed: black alpha 0 leaves the characters at full ink, 1 hides them.
   * The renderer lays this over the characters in the colour of the paper, so one <pre> can carry many greys.
   */
  veil?(g: CanvasRenderingContext2D, env: Env): void
  labels?(env: Env): readonly Label[]
  /**
   * Pointer input in scene coordinates. Return true to take the gesture (the renderer then redraws): on 'down'
   * or on any later 'move'. From then on the pointer is captured, text is not selected and the page does not
   * scroll until 'up' or 'cancel'. Until a scene takes it, scrolling and selecting behave as usual.
   */
  input?(event: PointerInput, env: Env): boolean
  /**
   * Called before every draw: once a second, every frame while `fps` is above 0 (read afresh each frame, so a
   * scene can raise it to keep itself running), and after input. Not called while the scene is off screen or
   * the tab is hidden. Returns names of sounds to play.
   */
  step?(env: Env): readonly string[] | void
}
