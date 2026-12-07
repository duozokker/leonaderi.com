// Renders the raster icons from the one mark (a caret on a dotted line: the page is read upwards).
// Usage: node tools/meta/icons.mjs   (uses sharp from tools/ascii; run `npm ci` there first)
import { writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'

const require = createRequire(resolve(import.meta.dirname, '../ascii/package.json'))
const sharp = require('sharp')
const out = resolve(import.meta.dirname, '../../public')

/** The mark on paper. `pad` is the empty margin as a fraction of the side. */
function mark(side, pad) {
  const scale = (side * (1 - 2 * pad)) / 32
  const shift = side * pad
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${side}" height="${side}">
  <rect width="100%" height="100%" fill="#fcfcfc"/>
  <g transform="translate(${shift} ${shift}) scale(${scale})" fill="#111" stroke="#111">
    <path d="M7 15.5 16 6l9 9.5" fill="none" stroke-width="3.6" stroke-linecap="square"/>
    <rect x="14" y="18" width="4" height="4" stroke="none"/>
    <rect x="14" y="24" width="4" height="4" stroke="none"/>
  </g>
</svg>`)
}

const png = (side, pad) => sharp(mark(side, pad)).png({ compressionLevel: 9, palette: true }).toBuffer()

/** An .ico file that holds PNG images (every current browser reads these). */
function ico(images) {
  const header = Buffer.alloc(6 + 16 * images.length)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(images.length, 4)
  let offset = header.length
  images.forEach(({ side, data }, i) => {
    const at = 6 + 16 * i
    header.writeUInt8(side === 256 ? 0 : side, at)
    header.writeUInt8(side === 256 ? 0 : side, at + 1)
    header.writeUInt16LE(1, at + 4)
    header.writeUInt16LE(32, at + 6)
    header.writeUInt32LE(data.length, at + 8)
    header.writeUInt32LE(offset, at + 12)
    offset += data.length
  })
  return Buffer.concat([header, ...images.map((image) => image.data)])
}

writeFileSync(resolve(out, 'apple-touch-icon.png'), await png(180, 0.16))
writeFileSync(resolve(out, 'icons/icon-192.png'), await png(192, 0.16))
writeFileSync(resolve(out, 'icons/icon-512.png'), await png(512, 0.16))
// Maskable icons are cropped to a circle by Android: keep the mark inside the safe 80 %.
writeFileSync(resolve(out, 'icons/icon-maskable-512.png'), await png(512, 0.26))
writeFileSync(
  resolve(out, 'favicon.ico'),
  ico(await Promise.all([16, 32, 48].map(async (side) => ({ side, data: await png(side, 0.04) })))),
)
console.log('icons written to public/')
