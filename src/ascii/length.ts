/**
 * Evaluates the CSS lengths a scene gives for its height (`max(100svh, 760px)`, `calc(120vw + 2rem)`) for a
 * given window, so the build can draw a still at the size the box will have. Supports px, rem, em, the
 * viewport units, + - * /, parentheses, calc(), min(), max(), clamp() and round() with its strategies.
 */

export type Viewport = { readonly w: number; readonly h: number; readonly rem?: number }

const UNITS: Record<string, (v: Viewport) => number> = {
  px: () => 1,
  rem: (v) => v.rem ?? 16,
  em: (v) => v.rem ?? 16,
  vw: (v) => v.w / 100,
  svw: (v) => v.w / 100,
  lvw: (v) => v.w / 100,
  dvw: (v) => v.w / 100,
  vh: (v) => v.h / 100,
  svh: (v) => v.h / 100,
  lvh: (v) => v.h / 100,
  dvh: (v) => v.h / 100,
  vmin: (v) => Math.min(v.w, v.h) / 100,
  vmax: (v) => Math.max(v.w, v.h) / 100,
}

const FUNCTIONS: Record<string, (args: number[]) => number> = {
  calc: (a) => a[0],
  min: (a) => Math.min(...a),
  max: (a) => Math.max(...a),
  clamp: (a) => Math.max(a[0], Math.min(a[1], a[2])),
}

/** How round() rounds `a` to a multiple of `b`, by its first argument. */
const ROUNDING: Record<string, (a: number, b: number) => number> = {
  nearest: (a, b) => Math.round(a / b) * b,
  up: (a, b) => Math.ceil(a / b) * b,
  down: (a, b) => Math.floor(a / b) * b,
  'to-zero': (a, b) => Math.trunc(a / b) * b,
}

/** The length in CSS pixels. Throws on anything it does not understand. */
export function cssLength(text: string, view: Viewport): number {
  const tokens = text.match(/\d*\.?\d+(?:e[+-]?\d+)?[a-z%]*|[a-z-]+\(|[a-z]+(?:-[a-z]+)*|[()+\-*/,]/gi)
  if (!tokens || tokens.join('').replace(/\s/g, '') !== text.replace(/\s/g, '')) throw new Error(`cannot read the length "${text}"`)
  let at = 0
  const peek = (): string | undefined => tokens[at]
  const take = (want?: string): string => {
    const token = tokens[at++]
    if (token === undefined || (want !== undefined && token !== want)) throw new Error(`cannot read the length "${text}"`)
    return token
  }

  function sum(): number {
    let value = product()
    while (peek() === '+' || peek() === '-') value = take() === '+' ? value + product() : value - product()
    return value
  }
  function product(): number {
    let value = unary()
    while (peek() === '*' || peek() === '/') value = take() === '*' ? value * unary() : value / unary()
    return value
  }
  function unary(): number {
    if (peek() === '-') {
      take()
      return -unary()
    }
    return atom()
  }
  function atom(): number {
    const token = take()
    if (token === '(') {
      const value = sum()
      take(')')
      return value
    }
    const fn = /^([a-z-]+)\($/i.exec(token)
    if (fn && fn[1].toLowerCase() === 'round') {
      let rounding = ROUNDING.nearest
      const named = ROUNDING[(peek() ?? '').toLowerCase()]
      if (named) {
        rounding = named
        take()
        take(',')
      }
      const a = sum()
      take(',')
      const b = sum()
      take(')')
      return rounding(a, b)
    }
    if (fn) {
      const apply = FUNCTIONS[fn[1].toLowerCase()]
      if (!apply) throw new Error(`unknown function ${fn[1]} in "${text}"`)
      const args = [sum()]
      while (peek() === ',') {
        take()
        args.push(sum())
      }
      take(')')
      return apply(args)
    }
    const number = /^(\d*\.?\d+(?:e[+-]?\d+)?)([a-z%]*)$/i.exec(token)
    if (!number) throw new Error(`cannot read "${token}" in "${text}"`)
    const unit = number[2].toLowerCase()
    if (unit === '') return Number(number[1])
    const scale = UNITS[unit]
    if (!scale) throw new Error(`unknown unit ${unit} in "${text}"`)
    return Number(number[1]) * scale(view)
  }

  const value = sum()
  if (at !== tokens.length) throw new Error(`cannot read the length "${text}"`)
  return value
}
