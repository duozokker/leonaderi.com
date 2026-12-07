// Makes the link preview image public/og.png: 1200 x 630 px (1.91:1), a PNG under 300 KB.
//
// Usage: node tools/meta/og.mjs <input> [--out file.png] [--scale 1|2] [--max-kb 300]
//
//   <input>  a rendered ASCII still (.png, .jpg or .webp; the final artwork), or an ASCII text file (.txt)
//   --out    where to write (default public/og.png)
//   --scale  2 draws at 2400 x 1260 for dense screens; the default 1 gives exactly the size the page declares
//   --max-kb warn above this size (default 300: the limit WhatsApp is reported to enforce; Meta documents 600)
//
// An image is scaled to cover the frame and cropped from the centre, so render the still at 1200:630 (or larger,
// same ratio) and keep what matters away from the edges. A text file is drawn as the panorama along the bottom
// edge with the name above it. Uses @napi-rs/canvas and sharp from tools/ascii (run `npm ci` there first).
import { readFileSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { extname, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '../..')
const require = createRequire(resolve(root, 'tools/ascii/package.json'))
const sharp = require('sharp')

const W = 1200
const H = 630
const PAPER = '#fcfcfc'
const INK = '#111111'
const GREY = '#6b6b6b'
const DRAW = '#9a9a9a'

const args = process.argv.slice(2)
const option = (name, fallback) => {
  const at = args.indexOf(`--${name}`)
  if (at < 0) return fallback
  const [value] = args.splice(at, 2).slice(1)
  return value ?? fallback
}
const out = resolve(option('out', resolve(root, 'public/og.png')))
const scale = Number(option('scale', '1'))
const maxKb = Number(option('max-kb', '300'))
const input = args[0]

if (!input || !(scale === 1 || scale === 2) || !(maxKb > 0)) {
  console.error('Usage: node tools/meta/og.mjs <still.png | art.txt> [--out file.png] [--scale 1|2] [--max-kb 300]')
  process.exit(2)
}

/** A text file as a picture: the panorama standing on the bottom edge, the name above it. */
function fromText(file) {
  const { createCanvas, GlobalFonts } = require('@napi-rs/canvas')
  GlobalFonts.registerFromPath(resolve(root, 'public/fonts/jetbrains-mono-latin.woff2'), 'Mono')

  const art = readFileSync(file, 'utf8').replace(/\n+$/, '').split('\n')
  const cols = Math.max(...art.map((line) => line.length))
  const canvas = createCanvas(W * scale, H * scale)
  const ctx = canvas.getContext('2d')
  ctx.scale(scale, scale)
  ctx.fillStyle = PAPER
  ctx.fillRect(0, 0, W, H)

  const size = W / (cols * 0.6)
  const row = size * 1.25
  ctx.font = `${size}px Mono`
  ctx.textBaseline = 'top'
  ctx.fillStyle = DRAW
  const top = H - art.length * row
  art.forEach((line, i) => {
    // One character at a time: the grid must not drift with kerning or hinting.
    for (let c = 0; c < line.length; c++) {
      if (line[c] !== ' ') ctx.fillText(line[c], c * size * 0.6, top + i * row)
    }
  })

  const text = 30
  const x = 96
  let y = 96
  ctx.fillStyle = INK
  ctx.font = `600 ${text}px Mono`
  ctx.fillText('Leo Naderi', x, y)
  y += text * 1.6
  ctx.font = `${text}px Mono`
  ctx.fillText('Co-founder of Artesiana', x, y)
  y += text * 1.6
  ctx.fillText('and Sachbearbeiter.io.', x, y)
  y += text * 1.6
  ctx.fillStyle = GREY
  ctx.fillText('Berlin', x, y)
  return canvas.toBuffer('image/png')
}

const kind = extname(input).toLowerCase()
const source = kind === '.txt' ? fromText(resolve(input)) : resolve(input)

// Greyscale artwork keeps its tones with a small palette; this is what brings the file under the limit.
const png = await sharp(source)
  .resize(W * scale, H * scale, { fit: 'cover', position: 'centre' })
  .flatten({ background: PAPER })
  .png({ compressionLevel: 9, effort: 10, palette: true, colours: 128, dither: 0.5 })
  .toBuffer()

writeFileSync(out, png)
const kb = Math.round(statSync(out).size / 1024)
console.log(`${out}: ${W * scale} x ${H * scale}, ${kb} KB`)
if (kb > maxKb) {
  console.warn(`Over ${maxKb} KB. WhatsApp may drop the preview image. Try fewer tones, --scale 1, or less detail at the edges.`)
  process.exitCode = kb > 600 ? 1 : 0
}
