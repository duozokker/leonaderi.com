// Composes the still for the share image: the name and the co-founder line at the left, the great circle at the right,
// on white paper. Written at 1200 x 630; tools/meta/og.mjs turns the result into public/og.png.
//
// Usage: node tools/meta/og-compose.mjs <circle.png> <out.png>      (circle.png comes from og-shot.mjs)
//
// The page's characters are 3 x 6 px. Scaled down with the whole page they turn to grey mush, so the picture is built
// instead: the circle (the ring with its nine nodes, not the outer life line) is cut out of the 3x shot and set at
// 0.8 of its size on the page, so its cells are about 2.4 x 4.8 px; the name is set in type the page does not use at
// that size, large enough to read in a preview 300 px wide.
import { writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'

const root = resolve(import.meta.dirname, '../..')
const require = createRequire(resolve(root, 'tools/ascii/package.json'))
const sharp = require('sharp')
const { createCanvas, GlobalFonts } = require('@napi-rs/canvas')

const [input, out] = process.argv.slice(2)
if (!input || !out) {
  console.error('Usage: node tools/meta/og-compose.mjs <circle.png> <out.png>')
  process.exit(2)
}

const W = 1200
const H = 630
const PAPER = '#fcfcfc'
const INK = '#111111'

// Where the circle stands in the 1440 x 1100 shot at 3x (measured on the page; look at the result if the layout changes).
const SHOT = { cx: 2668, cy: 1307, r: 1166 }
const ON_PAGE = { cx: 862, cy: H / 2, r: 312 }

const side = Math.round(SHOT.r * 2)
const crop = await sharp(input)
  .extract({ left: SHOT.cx - SHOT.r, top: SHOT.cy - SHOT.r, width: side, height: side })
  .resize(ON_PAGE.r * 2, ON_PAGE.r * 2, { kernel: 'lanczos3' })
  .composite([{ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${ON_PAGE.r * 2}" height="${ON_PAGE.r * 2}"><circle cx="${ON_PAGE.r}" cy="${ON_PAGE.r}" r="${ON_PAGE.r}"/></svg>`), blend: 'dest-in' }])
  .png()
  .toBuffer()

GlobalFonts.registerFromPath(resolve(root, 'public/fonts/jetbrains-mono-latin.woff2'), 'Mono')
const canvas = createCanvas(W, H)
const ctx = canvas.getContext('2d')
ctx.fillStyle = PAPER
ctx.fillRect(0, 0, W, H)
const { Image } = require('@napi-rs/canvas')
const image = new Image()
image.src = crop
ctx.drawImage(image, ON_PAGE.cx - ON_PAGE.r, ON_PAGE.cy - ON_PAGE.r)

ctx.fillStyle = INK
ctx.textBaseline = 'alphabetic'
const x = 64
ctx.font = '700 72px Mono'
ctx.fillText('Leo Naderi', x, 290)
ctx.font = '400 36px Mono'
;['Co-founder of', 'Artesiana and', 'Sachbearbeiter.io.'].forEach((line, i) => ctx.fillText(line, x, 358 + i * 52))

writeFileSync(out, canvas.toBuffer('image/png'))
console.log(`${out}: ${W} x ${H}`)
