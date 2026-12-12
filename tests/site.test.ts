import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'
import { injectScenes, MARKER } from '../build/scenes-plugin.ts'
import type { SceneStill } from '../build/stills.ts'
import { COLUMN, PLAQUE } from '../src/figure/sheet.ts'

const root = resolve(import.meta.dirname, '..')
const read = (path: string): string => readFileSync(resolve(root, path), 'utf8')
const index = read('index.html')
const ORIGIN = 'https://www.leonaderi.com'
const SCENES = ['sky', 'mainz', 'darmstadt', 'berlin', 'now']
/** Between them the long ways: paper and trunk, a box and nothing else. */
const WAYS = ['way-mainz', 'way-darmstadt', 'way-berlin', 'way-now']
const ALL = ['sky', 'way-mainz', 'mainz', 'way-darmstadt', 'darmstadt', 'way-berlin', 'berlin', 'way-now', 'now']

/** Every place a visitor may be sent to. A new link has to be added here on purpose. */
const LINKS = [
  'https://sachbearbeiter.io',
  'https://www.artesiana.de',
  'https://www.getagent2.dev',
  'https://www.meditor24.de',
  'https://trawlmcp.com',
  'https://www.praxisbridge.de',
  'https://github.com/Artesiana/bridge-anything',
  'https://www.kontaktscanner.de',
  'https://github.com/duozokker/skill-viewer',
  'https://github.com/duozokker/zack',
  'https://github.com/duozokker/Thesis-FlashGen',
  'https://github.com/duozokker/DiscordWallet',
  'https://github.com/duozokker/blockchain-facharbeit',
  'https://github.com/duozokker',
  'https://www.linkedin.com/in/leo-naderi/',
  'https://x.com/nichtleoo',
  'https://www.instagram.com/nicht.leo/',
  'mailto:leoschayan@gmail.com',
  '/cv.txt',
  '/impressum/',
  '#now-title',
]

function attributes(html: string, tag: string, name: string): string[] {
  const found: string[] = []
  for (const match of html.matchAll(new RegExp(`<${tag}\\b[^>]*?\\s${name}="([^"]*)"`, 'g'))) found.push(match[1])
  return found
}

describe('the page', () => {
  it('links only to known places, and to each of them', () => {
    const hrefs = attributes(index, 'a', 'href')
    for (const href of hrefs) expect(LINKS).toContain(href)
    for (const link of LINKS) expect(hrefs).toContain(link)
  })

  it('does not mention MandantLink, whose site is down', () => {
    expect(index).not.toMatch(/mandantlink/i)
  })

  it('gives every row a key of its own, so a scene can answer to it', () => {
    const rows = [...index.matchAll(/<ul class="(?:rows|works)">([\s\S]*?)<\/ul>/g)].flatMap((m) => m[1].match(/<li\b[^>]*>/g) ?? [])
    expect(rows.length).toBe(10 + 5 + 4 + 3)
    const keys = rows.map((li) => /data-symbol="([a-z0-9]+)"/i.exec(li)?.[1])
    expect(keys.every(Boolean)).toBe(true)
    expect(new Set(keys).size).toBe(keys.length)
    const mainz = /<section[^>]*id="mainz"[\s\S]*?<\/section>/.exec(index)![0]
    expect([...mainz.matchAll(/data-symbol="([a-z]+)"/g)].map((m) => m[1])).toEqual(['ipod', 'discord', 'wallet', 'jufo'])
    const darmstadt = /<section[^>]*id="darmstadt"[\s\S]*?<\/section>/.exec(index)![0]
    expect([...darmstadt.matchAll(/data-symbol="([a-z]+)"/g)].map((m) => m[1])).toEqual(['tuda', 'tiktok', 'tutor', 'heraeus', 'flashgen'])
    const berlin = /<section[^>]*id="berlin"[\s\S]*?<\/section>/.exec(index)![0]
    expect([...berlin.matchAll(/data-symbol="([a-z]+)"/g)].map((m) => m[1])).toEqual(['tuberlin', 'artesiana', 'sachbearbeiter'])
  })

  it('gives every row and every header line a second line, kept in the page', () => {
    const lists = [...index.matchAll(/<ul class="(rows|works)">([\s\S]*?)<\/ul>/g)]
    const rows = lists.flatMap((m) => (m[2].match(/<li\b[\s\S]*?<\/li>/g) ?? []).map((li) => ({ kind: m[1], li })))
    expect(rows).toHaveLength(10 + 5 + 4 + 3)
    for (const { kind, li } of rows) {
      // a product's line is written into the wide slot of the bottom block, so it may run to three short lines
      const most = kind === 'works' ? 112 : 90
      const more = /<span class="more">([^<]*)<\/span><\/li>$/.exec(li)?.[1] ?? ''
      expect(more.length, li).toBeGreaterThanOrEqual(20)
      expect(more.length, li).toBeLessThanOrEqual(most)
    }
    const now = /<section[^>]*id="now"[\s\S]*?<\/section>/.exec(index)![0]
    const head = /<h1 id="now-title" tabindex="-1">Leo Naderi<\/h1>\s*<p class="more">([^<]*)<\/p>\s*<p>Co-founder[^<]*<\/p>\s*<p class="more">([^<]*)<\/p>\s*<p class="grey">Berlin<span data-clock><\/span><\/p>\s*<p class="more">([^<]*)<\/p>\s*<ul class="links">/.exec(now)
    expect(head).not.toBeNull()
    for (const more of head!.slice(1)) {
      expect(more.length).toBeGreaterThanOrEqual(20)
      expect(more.length).toBeLessThanOrEqual(90)
    }
  })

  it("writes a city row's line on the tablet over its list, and keeps the slot under the products", () => {
    for (const id of ['mainz', 'darmstadt', 'berlin']) {
      const section = new RegExp(`<section[^>]*id="${id}"[\\s\\S]*?</section>`).exec(index)![0]
      expect(section).toMatch(/<\/ul>\s*<p class="plaque" data-gloss aria-hidden="true" hidden><\/p>\s*<\/div>/)
    }
    const now = /<section[^>]*id="now"[\s\S]*?<\/section>/.exec(index)![0]
    expect(now).toMatch(/<\/ul>\s*<p class="gloss" data-gloss aria-hidden="true" hidden><\/p>\s*<\/header>/)
    const style = read('src/style.css')
    // a fixed place: nothing follows the pointer, nothing is laid over the sheet
    expect(style).not.toMatch(/\.slip\b/)
    expect(read('src/gloss.ts')).not.toMatch(/clientX|clientY|pointermove/)
    const plaque = /\n\.plaque \{([^}]*)\}/.exec(style)?.[1] ?? ''
    expect(plaque).toContain('position: absolute;')
    expect(plaque).not.toMatch(/border|shadow|radius|transition|animation|background/)
    // where the figure draws its frame
    expect(plaque).toContain(`bottom: calc(100% + ${PLAQUE.gap}px);`)
    expect(plaque).toContain(`height: ${PLAQUE.tall}px;`)
    expect(style).toMatch(new RegExp(`\\.text \\{[^}]*left: var\\(--edge\\);[^}]*width: 40ch;`))
    expect(style).toContain(`--edge: ${COLUMN.edge}px;`)
    expect(COLUMN.wide).toBe(40 * 9)
    expect(read('src/print.css')).toMatch(/html body \.more,\nhtml body \.plaque,/)
  })

  it('gives one follower count, the one Leo allows, and only in the hidden line', () => {
    const counts = [...index.matchAll(/([^\s>]+(?:\s\w+)?)\s+followers/gi)].map((m) => m[1])
    expect(counts).toEqual(['60,000'])
    expect(index).toMatch(/<span class="more">[^<]*60,000 followers[^<]*<\/span>/)
  })

  it('opens a shared circuit at the bottom, and a real #place where it is', () => {
    const source = /var place = location\.hash && !(\/.+\/)\.test/.exec(index)![1]
    const sigil = new RegExp(source.slice(1, -1))
    expect(sigil.test('#12')).toBe(true)
    expect(sigil.test('#03.41.07.99')).toBe(true)
    expect(sigil.test('#now')).toBe(false)
    expect(sigil.test('#1.2')).toBe(false)
  })

  it('lands the CV after layout and respects a restored or manually changed scroll position', async () => {
    const scripts = [...index.matchAll(/<script>([\s\S]*?)<\/script>/g)]
    const landing = scripts.at(-1)![1]
    async function visit({
      type = 'navigate', hash = '', restored = 0, titleY = 9700, moveTo, height = 900, circle,
    }: { type?: string; hash?: string; restored?: number; titleY?: number; moveTo?: number; height?: number; circle?: { top: number; bottom: number } } = {}) {
      // the section of the present begins with the great circle; on wide windows the name lies inside it
      const box = circle ?? { top: titleY - 72, bottom: titleY - 72 + 900 }
      const positions: number[] = []
      const window = {
        scrollY: restored,
        AudioContext: undefined,
        scrollTo(_: number, y: number) {
          window.scrollY = y
          positions.push(y)
        },
        scrollBy(_: number, dy: number) {
          window.scrollTo(0, window.scrollY + dy)
        },
      }
      let fontsLoaded!: () => void
      const document = {
        querySelector: () => null,
        documentElement: { scrollHeight: 10_400, clientHeight: height },
        getElementById: (id: string) => id === 'now'
          ? {
              scrollIntoView: () => window.scrollTo(0, box.top),
              querySelector: () => ({ getBoundingClientRect: () => ({ bottom: box.bottom - window.scrollY }) }),
            }
          : { getBoundingClientRect: () => ({ top: titleY - window.scrollY, bottom: titleY + 18 - window.scrollY }) },
        fonts: { ready: new Promise<void>((resolve) => { fontsLoaded = resolve }) },
      }
      runInNewContext(landing, { document, window, location: { hash }, performance: { getEntriesByType: () => [{ type }] } })
      if (moveTo !== undefined) window.scrollY = moveTo
      fontsLoaded()
      await document.fonts.ready
      return positions
    }

    expect(await visit()).toEqual([9500, 9500])
    expect(await visit({ titleY: 9200 })).toEqual([9128, 9128])
    expect(await visit({ moveTo: 6000 })).toEqual([9500])
    expect(await visit({ restored: 6000 })).toEqual([])
    expect(await visit({ type: 'reload' })).toEqual([])
    expect(await visit({ type: 'back_forward' })).toEqual([])
    expect(await visit({ hash: '#berlin' })).toEqual([])
    // A phone: the circle stands over the name. The visit begins at the circle, whole, also where the page ends
    // so soon under the name that its end would cut the circle (a narrow, tall window).
    const phone = { titleY: 9700, circle: { top: 9273, bottom: 9682 } }
    expect(await visit({ ...phone, height: 844 })).toEqual([9273, 9273])
    expect(await visit({ ...phone, height: 568 })).toEqual([9273, 9273])
    // on its side the window is lower than the circle: far enough down to show the name
    expect(await visit({ ...phone, height: 375 })).toEqual([9273, 9367, 9273, 9367])
  })

  it('keeps the nine nodes in order and lists Zack after them', () => {
    const symbols = [...index.matchAll(/<li data-symbol="([A-Za-z0-9]{2})"/g)].map((m) => m[1])
    expect(symbols).toEqual(['Sb', 'Ar', 'A2', 'Md', 'Tr', 'Pb', 'Ba', 'Ks', 'Sv', 'Zk'])
  })

  it('has a box for every scene of the figure, in its order, the ways as bare sections between the places', () => {
    expect([...index.matchAll(/data-scene="([a-z-]+)"/g)].map((m) => m[1])).toEqual(ALL)
    for (const id of WAYS) {
      expect(index).toContain(`<section class="scene way" aria-hidden="true">\n      <div class="fig" data-scene="${id}"><!-- scene:${id} --></div>\n    </section>`)
    }
  })

  it('gives every scene one figure box after its text, as an image with a label', () => {
    for (const id of SCENES) {
      const section = new RegExp(`<section[^>]*id="${id}"[\\s\\S]*?</section>`).exec(index)?.[0] ?? ''
      const box = new RegExp(`<div class="fig" data-scene="${id}" role="img" aria-label="[^"]{12,}"><!-- scene:${id} --></div>`)
      expect(section).toMatch(box)
      expect(section.indexOf('class="text"')).toBeLessThan(section.indexOf('class="fig"'))
    }
  })

  it('describes the Berlin plate as the Körnerpark arcade', () => {
    expect(index).toMatch(/data-scene="berlin" role="img" aria-label="[^"]*arcade wall with nine openings[^"]*"/)
  })

  it('loads nothing from other servers', () => {
    const sources = [
      ...attributes(index, 'script', 'src'),
      ...attributes(index, 'link', 'href').filter((href) => !href.startsWith(ORIGIN)),
      ...attributes(index, 'img', 'src'),
    ]
    for (const source of sources) expect(source.startsWith('/')).toBe(true)
  })

  it('describes itself to search engines and link previews', () => {
    expect(index).toContain(`<link rel="canonical" href="${ORIGIN}/" />`)
    expect(index).toContain(`<meta property="og:image" content="${ORIGIN}/og.png" />`)
    expect(index).toMatch(/<meta name="description" content="[^"]{40,160}"/)
    const data = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(index)
    const graph = JSON.parse(data![1])['@graph'] as { '@type': string; sameAs?: string[] }[]
    const person = graph.find((node) => node['@type'] === 'Person')
    expect(person?.sameAs).toEqual([
      'https://github.com/duozokker',
      'https://www.linkedin.com/in/leo-naderi/',
      'https://x.com/nichtleoo',
      'https://www.instagram.com/nicht.leo/',
    ])
  })

  it('never publishes a phone number', () => {
    expect(index.replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/, '')).not.toMatch(/\+49|\b0\d{3}[ /]?\d{5,}/)
  })
})

describe('the stills in the page', () => {
  const still = (text: string) => ({ cols: 4, rows: 2, w: 12, h: 12, text, labels: '<span class="lb">A</span>', veil: null })
  const stills: SceneStill[] = ALL.map((id) => ({
    id,
    cell: 3,
    dark: id === 'sky',
    height: { wide: 'max(100svh, 760px)', narrow: '120vw' },
    wide: still('<@#>'),
    narrow: still('..'),
  }))

  it('fill every box, escaped, with the heights in the head before any script', () => {
    const html = injectScenes(index, stills)
    MARKER.lastIndex = 0
    expect(MARKER.test(html)).toBe(false)
    expect(html).toContain('&lt;@#&gt;')
    const style = html.indexOf('<style id="scene-boxes">')
    expect(style).toBeGreaterThan(0)
    expect(style).toBeLessThan(html.indexOf('</head>'))
    expect(html).toContain('[data-scene="now"]{--h:max(100svh, 760px);--cell:3}')
    expect(html).toMatch(/@media \(max-width: 699\.98px\)\{[^}]*\[data-scene="sky"\]\{--h:120vw\}/)
  })

  it('refuse a box without a scene', () => {
    expect(() => injectScenes(index, stills.slice(1))).toThrow(/sky/)
  })
})

describe('the files beside the page', () => {
  it.each([
    'favicon.ico',
    'favicon.svg',
    'apple-touch-icon.png',
    'og.png',
    'robots.txt',
    'sitemap.xml',
    'site.webmanifest',
    'cv.txt',
    'llms.txt',
    'fonts/jetbrains-mono-latin.woff2',
  ])('public/%s exists', (file) => {
    expect(existsSync(resolve(root, 'public', file))).toBe(true)
  })

  it('names the same address everywhere', () => {
    expect(read('public/robots.txt')).toContain(`Sitemap: ${ORIGIN}/sitemap.xml`)
    expect(read('public/sitemap.xml')).toContain(`<loc>${ORIGIN}/</loc>`)
    expect(read('public/llms.txt')).toContain(`${ORIGIN}/cv.txt`)
  })

  it('has a manifest whose icons exist', () => {
    const manifest = JSON.parse(read('public/site.webmanifest')) as { icons: { src: string }[] }
    expect(manifest.icons.length).toBeGreaterThan(0)
    for (const icon of manifest.icons) expect(existsSync(resolve(root, 'public', `.${icon.src}`))).toBe(true)
  })

  it('keeps the plain-text CV within 72 columns', () => {
    for (const line of read('public/cv.txt').split('\n')) expect(line.length).toBeLessThanOrEqual(72)
  })

  it('keeps the imprint and the 404 page out of search results', () => {
    expect(read('impressum/index.html')).toContain('<meta name="robots" content="noindex" />')
    expect(read('404.html')).toContain('<meta name="robots" content="noindex" />')
  })
})
