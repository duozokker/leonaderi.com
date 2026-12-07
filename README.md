# leonaderi.com

Leo Naderi's personal site: one long sheet of white paper, read from the bottom up. A figure drawn in ASCII
characters (a great circle at the bottom, three city drawings, the night sky at the top) stands next to the CV,
which is ordinary HTML text.

Static site: Vite 7 and plain TypeScript, no framework, no runtime dependencies. Hosted on Vercel (framework
Vite, output `dist`).

## Run, test, build

```sh
npm ci
npm run dev       # local server
npm test          # vitest
npm run lint      # eslint
npm run build     # tsc -b, vite build into dist/, then the CSP hash check (see below)
npm run verify    # lint, test, build: what CI runs
```

Node 24 or later: the build draws the stills by running TypeScript files directly (`node build/stills.ts`).

## The test clock

The page shows the real moment in Berlin (the clock beside "Berlin", the shadow of the gnomon in the great
circle). Two query parameters show another moment:

| Query | What |
|---|---|
| `?at=2026-06-21T12:00` | That moment in Berlin time (`YYYY-MM-DD` or `YYYY-MM-DDTHH:MM[:SS]`). The clock runs on from there. |
| `?fast=2` | Hours per second (`2` runs a day in twelve seconds). Combine with `?at` to start at a given hour. |

`src/clock.ts` reads them. Use `?at=` whenever a picture has to be reproducible.

## Layout of the code

| Path | What |
|---|---|
| `index.html` | The whole page; `404.html` and `impressum/index.html` are the other two. Source order is reading order: the CV first, the sky last. CSS lays the sheet out from the bottom up. Each section holds its text and a figure box (`data-scene`). |
| `src/main.ts` | Starts the clock, the stage, the row texts (`gloss`), motion and sound. |
| `src/ascii/` | The engine. `types.ts` is the contract between renderer and drawings (`Scene`, `Env`, `Label`). `render.ts` draws a scene into a tone canvas and turns it into rows; `convert.ts` maps tone to the ramp ` .:-=+*#%@`; `stage.ts` is the renderer in the page (one `<pre>` per scene, labels over it, a veil canvas over both; a scene is drawn only while on screen); `boil.ts` varies the characters between draws; `labels.ts`, `length.ts` are helpers shared with the build. |
| `src/figure/` | The scenes: one per section (`sky`, `cities` for Mainz, Darmstadt and Berlin, `now` for the great circle, `ways` for the trunk between them), plus `sheet.ts` (geometry of the sheet), `stamps.ts`, `ink.ts`, `galaxy.ts`, `words.ts`. |
| `src/circuit/` | The hidden circuit of the great circle: its logic, drawing, pointer handling and sounds. Its state travels in the URL hash. |
| `src/sound/` | A few quiet sounds; nothing plays before the first click. See `src/sound/README.md`. |
| `src/gloss.ts` | The second line of each CV row (`.more`): in the HTML for readers without scripts, shown in a fixed place when a row is asked. |
| `src/clock.ts`, `src/sun.ts`, `src/motion.ts` | The test clock, the sun over Berlin, and whether things may move (`prefers-reduced-motion` and the "motion" switch). |
| `src/style.css`, `src/pages.css`, `src/print.css` | The sheet, the two plain pages, the print version (the page prints as a one-page CV). |
| `build/` | The stills plugin. `stills.ts` draws a still of every scene with `@napi-rs/canvas`, using the same drawing code the page runs. `scenes-plugin.ts` writes them into the HTML at the `<!-- scene:NAME -->` markers (a wide and a narrow one) with the box heights in the head, so the figure shows without JavaScript and nothing shifts when the script takes over. The stills are drawn for 14:00 Berlin time on the day of the build. |
| `public/` | Copied to `dist/` as is: font (`fonts/`), plates (`plates/`), sound sprite (`sound/`), icons, `og.png`, `cv.txt`, `llms.txt`, `robots.txt`, `sitemap.xml`, `site.webmanifest`. |
| `tests/` | Vitest. `site.test.ts` checks the page, its links and the files beside it. |
| `tools/` | Offline tools, not part of the build: `ascii/` (plate to text converter and review sheets; its own `package.json`), `meta/` (icons, share image), `sound/` (renders `public/sound/scene.mp3`), `csp.ts` (see Headers). |

## Plates and stills

A plate is a picture in `public/plates/` (Mainz Cathedral, the Lion Gate in Darmstadt, the Körnerpark in
Berlin, the rocket). The plates are drawings made outside this repository; the figure code draws them into the
tone canvas of a scene, and the renderer turns tone into characters. `src/figure/cities.ts` holds each plate's
size and the point it is hung by; to swap a picture, change its entry there. `tools/ascii/` converts a picture
to characters for review (`tools/ascii/README.md`).

The characters are set 3 by 6 CSS pixels per cell. Browsers enforce minimum font sizes, so the `<pre>` is set
at 10px and scaled down with a CSS transform, by the factor `cell / measured advance` of the font.

## Headers

`vercel.json` sets the response headers: a Content-Security-Policy, `X-Content-Type-Options`, `Referrer-Policy`,
`Permissions-Policy`, and the cache rules. Inline scripts are allowed by hash only, so the hashes in
`vercel.json` must match the inline scripts of the pages. `node tools/csp.ts` checks this against `dist/`
(it runs at the end of `npm run build`, and `tests/csp.test.ts` checks the source pages). After editing an
inline script in an HTML file run `node tools/csp.ts --write` and commit `vercel.json`.

## The share image

`public/og.png` is 1200 x 630, under 300 kB: the name and the co-founder line at the left, the great circle at
the right, white paper. It is composed, not scaled down from the page. To regenerate it, from a build:

```sh
npm run build && npx vite preview --port 4173 &
npm i --no-save playwright-core && npx playwright-core install chromium   # once; not a dependency of the site
npm ci --prefix tools/ascii                                               # once: sharp and canvas for the tools
node tools/meta/og-shot.mjs http://127.0.0.1:4173/ /tmp/circle.png        # the circle at a fixed moment (?at)
node tools/meta/og-compose.mjs /tmp/circle.png /tmp/still.png             # type and circle on paper
node tools/meta/og.mjs /tmp/still.png                                     # palette PNG into public/og.png
```

The tags in the `<head>` of `index.html` (`og:image`, `og:image:width` and `height`, `twitter:image`) name the
file and its size; keep them in step. The icons are made by `node tools/meta/icons.mjs`.

## Changing things

- Facts and links: edit `index.html`, then `public/cv.txt` and `public/llms.txt` (`cv.txt` is the fuller record).
  New outbound links must be added to the list in `tests/site.test.ts`.
- A drawing: edit its scene in `src/figure/`. Its height lives in the scene; the build writes it into the page.

## Rules the site keeps

- The figure uses only the 95 printable ASCII characters.
- Text never animates. Under `prefers-reduced-motion` or with motion off, everything is a still.
- Nothing is loaded from other servers. No cookies, no analytics.
- Every height is in the HTML before any script or font runs; the page starts at the bottom, so nothing may shift.
- It works without JavaScript.

## Credits

The Körnerpark drawing is redrawn after a photograph by Frank Schubert (Wikimedia Commons, CC BY-SA 4.0); the
credit is on the imprint page (`impressum/index.html`, "Bildnachweis"). The font is JetBrains Mono (SIL Open
Font License, `public/fonts/OFL.txt`); the fonts used by `tools/ascii` carry their licences next to them in
`tools/ascii/fonts/`. The sounds are made with [earshot](https://github.com/Leonxlnx/earshot); their sources are
named in `src/sound/README.md`. Code: MIT, see `LICENSE`.
