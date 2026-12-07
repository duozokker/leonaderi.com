# leonaderi.com

Leo Naderi's personal site: one tall sheet, read from the bottom up. Now at the bottom, then Berlin, Darmstadt,
Mainz, and the night sky at the top. The sheet is one engraving in high-resolution tonal ASCII; every character is
real text you can select and copy.

Static site: Vite and plain TypeScript, no framework, no runtime dependencies. Hosted on Vercel.

```sh
npm ci
npm run dev       # local server
npm run verify    # lint, tests, production build (what CI runs)
```

## Other hours

The sheet follows the real sun over Berlin: by night it turns dark and the pointer becomes a lamp. Two query
parameters show other hours:

| Query | What |
|---|---|
| `?at=2026-06-21T12:00` | That moment, in Berlin time (`YYYY-MM-DD` or `YYYY-MM-DDTHH:MM[:SS]`). The clock runs on from there. |
| `?fast=2` | Hours per second: `2` runs a whole day in twelve seconds. Combine with `?at` to start at a given hour. |

For example `/?at=2026-12-07T15:30&fast=1` shows a December sunset in about a minute.

## How it is put together

| Path | What |
|---|---|
| `index.html` | The whole page. Source order is visual order: sky first, now last. Each section holds its text and a figure box (`data-scene`). A small inline script starts a fresh visit at the bottom. |
| `src/ascii/types.ts` | The contract between the renderer and the drawings: `Scene`, `Env`, `Label`. |
| `src/ascii/convert.ts` | Tone to characters: two samples per cell, the ramp ` .:-=+*#%@`, top-heavy and bottom-heavy marks. |
| `src/ascii/render.ts` | Draws a scene (and its shadow from the sun) into its tone canvas and turns it into rows. Runs in the page and at build time. |
| `src/ascii/stage.ts` | The renderer in the page: one `<pre>` per scene, labels over it, a veil canvas over both (greys, and the lamp at night). Draws a scene only while it is on screen: once a second, at the scene's `fps`, at 30 fps while water moves, after input. |
| `src/ascii/waves.ts` | The water over the whole figure: the pointer sends slow waves that bend the drawing and settle again. |
| `src/ascii/labels.ts` | Labels as real text: spans, and SVG text on circles. |
| `src/ascii/length.ts` | Evaluates a scene's CSS height (`max(100svh, 760px)`) for the build-time still. |
| `src/sun.ts`, `src/clock.ts` | The sun over Berlin, and the moment shown (`?at`, `?fast`). |
| `src/motion.ts` | Whether things may move: `prefers-reduced-motion` and the "motion" switch. |
| `src/figure/` | The drawings: one `Scene` per section. |
| `src/sound/` | A few quiet sounds, nothing before the first click. Made with [earshot](https://github.com/Leonxlnx/earshot). |
| `build/stills.ts` | Draws a still of every scene with `@napi-rs/canvas` (Node runs the same TypeScript). |
| `build/scenes-plugin.ts` | Writes the stills (wide and narrow) and the box heights into the HTML, so the page shows the figure without JavaScript and nothing shifts when the script takes over. |
| `tools/ascii/`, `tools/meta/` | Conversion and review tools, the icon set and the link preview image. |
| `public/` | Font, plates, sounds, icons, `cv.txt`, `llms.txt`, `robots.txt`, `sitemap.xml`. |

`src/sky.ts`, `src/sky-field.ts`, `src/sky.css` and `build/{sky-words,sky-markup,dusk}.ts` are the earlier sky
(the galaxy of words). Nothing imports them; `src/sky.ts` is left out of the type check and the linter until the
`sky` scene has taken the galaxy over.

## How the characters are set

A cell is 3 by 6 CSS pixels (480 columns at 1440px). Browsers enforce minimum font sizes and round small glyph
advances, so the `<pre>` is set at 10px on a 12px line and scaled down with a CSS transform; the script measures the
real advance of the font and scales by `cell / advance`, so columns land exactly on the canvas grid at any device
pixel ratio. While the visitor's selection reaches into a scene, its characters stand still.

## Rules the site keeps

- The figure uses only the 95 printable ASCII characters (enforced after every `rewrite`).
- Text never animates. Under `prefers-reduced-motion` or with motion off, everything is a still that changes only
  when the visitor acts.
- Nothing is loaded from other servers. No cookies, no analytics.
- Every height is in the HTML before any script or font: the page starts at the bottom, so nothing may shift.
- It works without JavaScript and prints as a one-page CV.

## Changing things

- Facts and links: edit `index.html`, then `public/cv.txt` and `public/llms.txt`. New outbound links must be added
  to the list in `tests/site.test.ts`.
- A drawing: edit its scene in `src/figure/`. Its height lives in the scene; the build writes it into the page.

The font is JetBrains Mono (SIL Open Font License, `public/fonts/OFL.txt`).
