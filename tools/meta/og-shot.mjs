// Takes the source picture of the share image: the great circle of the bottom block, with every line of text hidden,
// at a fixed moment (the test clock, ?at) so that the picture is the same every time.
//
// Usage: node tools/meta/og-shot.mjs <site-url> <out.png>      e.g. http://127.0.0.1:4173/ circle.png
//
// Needs playwright-core and a Chromium (neither is a dependency of the site: `npm i --no-save playwright-core`).
// The window is 1440 x 1100 at 3x, tall enough to hold the whole circle; og-compose.mjs cuts it out of this picture.
import { chromium } from 'playwright-core'

const [base, out] = process.argv.slice(2)
if (!base || !out) {
  console.error('Usage: node tools/meta/og-shot.mjs <site-url> <out.png>')
  process.exit(2)
}

const browser = await chromium.launch()
const page = await (await browser.newContext({ viewport: { width: 1440, height: 1100 }, deviceScaleFactor: 3, reducedMotion: 'reduce' })).newPage()
await page.goto(new URL('?at=2026-06-21T12:00', base).href)
await page.waitForTimeout(800)
await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight))
await page.waitForTimeout(1500)
await page.addStyleTag({ content: '#now .text, footer, [data-gloss] { visibility: hidden !important }' })
await page.waitForTimeout(500)
await page.screenshot({ path: out })
await browser.close()
