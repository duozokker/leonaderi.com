// Run after npm run build with Playwright and its Chromium installed:
// NODE_PATH=/path/to/node_modules node --test tools/site.browser.cjs
const assert = require('node:assert/strict')
const { once } = require('node:events')
const { readFile } = require('node:fs/promises')
const { createServer } = require('node:http')
const { extname, join } = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const { after, before, test } = require('node:test')
const { chromium, webkit } = require('playwright')
const config = require('../vercel.json')

const base = 'http://127.0.0.1:5460'
const dist = join(__dirname, '../dist')
const desktop = { width: 1440, height: 900 }
const phone = { width: 390, height: 844 }
const mime = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.css': 'text/css',
  '.png': 'image/png', '.woff2': 'font/woff2', '.mp3': 'audio/mpeg', '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json', '.ico': 'image/x-icon',
}

const server = createServer(async (req, res) => {
  const { pathname } = new URL(req.url, base)
  for (const { source, headers } of config.headers) {
    if (new RegExp(`^${source}$`).test(pathname)) {
      for (const { key, value } of headers) res.setHeader(key, value)
    }
  }
  let file = pathname.endsWith('/') ? pathname + 'index.html' : pathname
  let body = await readFile(join(dist, file)).catch(() => undefined)
  if (!body) {
    res.statusCode = 404
    file = '/404.html'
    body = await readFile(join(dist, file))
  }
  res.setHeader('Content-Type', mime[extname(file)] ?? 'application/octet-stream')
  res.end(body)
})

// The phone cases run in Chromium; PHONE_ENGINES=chromium,webkit runs them in WebKit as well (iPhone Safari's engine).
const engines = (process.env.PHONE_ENGINES ?? 'chromium').split(',')
let browser
let safari
before(async () => {
  await readFile(join(dist, 'index.html'))
  server.listen(5460, '127.0.0.1')
  await once(server, 'listening')
  browser = await chromium.launch({
    channel: 'chromium',
    executablePath: process.env.BROWSER_EXECUTABLE,
    ignoreDefaultArgs: ['--disable-back-forward-cache'],
  })
  if (engines.includes('webkit')) safari = await webkit.launch()
})
after(async () => {
  await browser?.close()
  await safari?.close()
  server.close()
})

async function withPage(run, { engine = browser, ...options } = {}) {
  const page = await engine.newPage({ viewport: desktop, reducedMotion: 'reduce', ...options })
  try {
    await page.addInitScript(() => {
      window.observed = { strikes: 0, tones: 0, captures: 0, violations: [], restored: false }
      addEventListener('securitypolicyviolation', (e) => observed.violations.push(e.violatedDirective))
      addEventListener('pageshow', (e) => { observed.restored = e.persisted })
      const strike = AudioBufferSourceNode.prototype.start
      AudioBufferSourceNode.prototype.start = function (...args) {
        observed.strikes++
        return strike.apply(this, args)
      }
      const tone = OscillatorNode.prototype.start
      OscillatorNode.prototype.start = function (...args) {
        observed.tones++
        return tone.apply(this, args)
      }
      const capture = Element.prototype.setPointerCapture
      Element.prototype.setPointerCapture = function (...args) {
        observed.captures++
        return capture.apply(this, args)
      }
    })
    await run(page)
    if (options.javaScriptEnabled !== false) {
      assert.deepEqual(await page.evaluate(() => observed.violations), [])
    }
  } finally {
    await page.close()
  }
}

async function align(page, selector, offset = 0) {
  await page.locator(selector).evaluate((el, y) => scrollBy(0, el.getBoundingClientRect().top + y), offset)
}
async function point(page, selector) {
  const { x, y, width, height } = await page.locator(selector).boundingBox()
  return { x: x + width / 2, y: y + height / 2 }
}
async function dragWire(page, moves = 10) {
  await align(page, '[data-scene=now]')
  const labels = '[data-scene=now] .labels.live'
  await page.locator(`${labels} [data-symbol=Sb]`).waitFor()
  const a = await point(page, `${labels} [data-symbol=Sb]`)
  const b = await point(page, `${labels} [data-symbol=Ar]`)
  await page.mouse.move(a.x, a.y)
  await page.mouse.down()
  await page.mouse.move(b.x, b.y, { steps: moves })
  await page.mouse.up()
}

test('a late circuit import saves the wire without clearing a later selection or replaying effects', async () => {
  await withPage(async (page) => {
    await page.route('**/assets/circuit-*.js', async (route) => {
      await delay(4000)
      await route.continue()
    })
    await page.goto(base)
    await dragWire(page, 100)
    const name = await page.locator('#now-title').boundingBox()
    await page.mouse.dblclick(name.x + 22, name.y + name.height / 2)
    const selected = await page.evaluate(() => getSelection().toString())
    const captures = await page.evaluate(() => observed.captures)
    assert.ok(selected.length > 0)
    await page.waitForFunction(() => location.hash === '#12', null, { timeout: 6500 })
    assert.deepEqual(await page.evaluate(() => [
      getSelection().toString(), observed.captures, observed.tones, observed.strikes,
    ]), [selected, captures, 0, 0])
  })
})

test('a gesture expires when the circuit stays blocked', async () => {
  await withPage(async (page) => {
    await page.clock.install()
    let release
    const stalled = new Promise((resolve) => { release = resolve })
    await page.route('**/assets/circuit-*.js', async (route) => {
      await stalled
      await route.continue()
    })
    try {
      await page.goto(base)
      await dragWire(page)
      await page.clock.fastForward(8100)
      const frames = await page.evaluate(() => __stage.timing.frames)
      const loaded = page.waitForResponse('**/assets/circuit-*.js')
      release()
      assert.ifError(await (await loaded).finished())
      // The late import redraws the figure after handling its buffer.
      await page.waitForFunction((before) => __stage.timing.frames > before, frames)
      assert.equal(await page.evaluate(() => location.hash), '')
      await dragWire(page)
      assert.equal(await page.evaluate(() => location.hash), '#12')
    } finally {
      release()
    }
  })
})

test('dragging from the name to Berlin selects only the interval on screen', async () => {
  await withPage(async (page) => {
    await page.goto(base)
    await align(page, '#now-title', -300)
    const name = await page.locator('#now-title').boundingBox()
    await page.mouse.move(name.x + 11, name.y + 12)
    await page.mouse.down()
    await page.mouse.move(name.x + 31, name.y + 12)
    await align(page, '#berlin-title', -300)
    const berlin = await page.locator('#berlin-title').boundingBox()
    await page.mouse.move(berlin.x + 24, berlin.y + 12, { steps: 3 })
    await page.mouse.up()
    const result = await page.evaluate(() => {
      const selection = getSelection()
      return {
        ends: [selection.anchorNode?.parentElement?.id, selection.focusNode?.parentElement?.id],
        figures: [...document.querySelectorAll('[data-scene]')]
          .filter((el) => selection.containsNode(el, true)).map((el) => el.dataset.scene),
        berlinRows: selection.containsNode(document.querySelector('#berlin .rows'), false),
        nowRows: selection.containsNode(document.querySelector('#now .works'), true),
        footer: selection.containsNode(document.querySelector('footer'), true),
      }
    })
    assert.deepEqual(result, {
      ends: ['now-title', 'berlin-title'], figures: ['berlin', 'way-now'],
      berlinRows: true, nowRows: false, footer: false,
    })
  })
})

test('Tab follows the rows down the page and the skip link focuses the only h1', async () => {
  await withPage(async (page) => {
    await page.goto(base)
    await page.evaluate(() => scrollTo(0, 0))
    await page.keyboard.press('Tab')
    assert.ok(await page.locator('.skip').evaluate((el) => el === document.activeElement))
    const groups = []
    const rows = []
    let previousY = 0
    for (let i = 0; i < 40; i++) {
      await page.keyboard.press('Tab')
      const [group, row, y] = await page.evaluate(() => {
        const el = document.activeElement
        return [el.closest('section, footer')?.id || el.closest('footer')?.tagName,
          el.closest('li[data-symbol]')?.dataset.symbol, el.getBoundingClientRect().top + scrollY]
      })
      if (!group) break
      if (groups.at(-1) !== group) groups.push(group)
      if (row) {
        rows.push(row)
        assert.ok(y >= previousY, `focus jumped upward to ${row}`)
        previousY = y
      }
    }
    assert.deepEqual(groups, ['mainz', 'darmstadt', 'berlin', 'now', 'FOOTER'])
    assert.equal(rows.length, 21)
    await page.keyboard.press('Tab')
    await page.keyboard.press('Enter')
    assert.equal(await page.locator('h1').count(), 1)
    assert.ok(await page.locator('h1').evaluate((el) => el === document.activeElement))
  })
})

async function strikeBell(page) {
  await align(page, '[data-scene=mainz]', 230)
  await page.locator('[data-scene=mainz] pre.live').waitFor()
  const fig = await page.locator('[data-scene=mainz]').boundingBox()
  await page.mouse.click(120, fig.y + 420)
}

test('a pending bell is cancelled after Mainz leaves the viewport, even if it returns before decode', async () => {
  await withPage(async (page) => {
    await page.route('**/sound/scene.mp3', async (route) => {
      await delay(3600)
      await route.continue()
    })
    await page.goto(base)
    const sprite = page.waitForResponse('**/sound/scene.mp3')
    await strikeBell(page)
    await page.evaluate(() => scrollTo(0, 0))
    await page.waitForFunction(() => document.getElementById('mainz').getBoundingClientRect().top > innerHeight)
    await delay(120)
    await align(page, '[data-scene=mainz]', 230)
    assert.ifError(await (await sprite).finished())
    await delay(200)
    assert.equal(await page.evaluate(() => observed.strikes), 0)
    // After the ordinary bell cooldown the decoded sprite can still be struck.
    await delay(250)
    await strikeBell(page)
    await page.waitForFunction(() => observed.strikes === 1)
  })
})

for (const width of [700, 768, 1024, 1440]) {
  test(`all still vessel labels fit at ${width}px with the entry blocked`, async () => {
    await withPage(async (page) => {
      await page.route('**/assets/main-*.js', (route) => route.abort())
      await page.goto(base + '/#now')
      await page.evaluate(() => document.fonts.ready)
      const labels = await page.locator('[data-scene=now]').evaluate((fig) => {
        const box = fig.getBoundingClientRect()
        return [...fig.querySelectorAll('.still .sym')].filter((el) => el.getClientRects().length).map((el) => {
          const label = el.getBoundingClientRect()
          return { symbol: el.dataset.symbol, fits: label.left >= box.left && label.right <= box.right &&
            label.top >= box.top && label.bottom <= box.bottom }
        })
      })
      assert.equal(labels.length, 9)
      assert.deepEqual(labels.filter((label) => !label.fits), [])
    }, { viewport: { ...desktop, width } })
  })
}

for (const failure of ['network error', 'stalled request']) {
  test(`every second line is visible after an entry bundle ${failure}`, async () => {
    await withPage(async (page) => {
      let release
      const stalled = new Promise((resolve) => { release = resolve })
      await page.route('**/assets/main-*.js', async (route) => {
        if (failure === 'stalled request') await stalled
        await route.abort()
      })
      try {
        await page.goto(base + '/#now', { waitUntil: failure === 'network error' ? 'load' : 'commit' })
        await page.waitForFunction(() => {
          const lines = [...document.querySelectorAll('.text .more')]
          return lines.length > 20 && lines.every((el) => {
            const style = getComputedStyle(el)
            return style.clipPath === 'none' && style.display !== 'none' && el.getBoundingClientRect().height > 1
          })
        }, null, { timeout: failure === 'network error' ? 1000 : 5500 })
      } finally {
        release()
      }
    })
  })
}

for (const viewport of [phone, desktop]) {
  test(`a fresh ${viewport.width}px visit lands with the name in view before a slow entry`, async () => {
    await withPage(async (page) => {
      await page.route('**/assets/main-*.js', async (route) => {
        await delay(2000)
        await route.continue()
      })
      await page.goto(base, { waitUntil: 'commit' })
      await page.waitForFunction(() => {
        const name = document.getElementById('now-title')?.getBoundingClientRect()
        return name?.top >= 0 && name.bottom <= innerHeight && !window.__stage
      }, null, { timeout: 1500 })
      await page.waitForLoadState()
      const name = await page.locator('#now-title').boundingBox()
      assert.ok(name.y >= 0 && name.y + name.height <= viewport.height)
    }, { viewport, isMobile: viewport === phone, hasTouch: viewport === phone })
  })
}

test('the no-JavaScript #now link shows the title', async () => {
  await withPage(async (page) => {
    await page.goto(base + '/#now')
    const name = await page.locator('#now-title').boundingBox()
    assert.ok(name.y >= 0 && name.y + name.height <= phone.height)
  }, { viewport: phone, isMobile: true, hasTouch: true, javaScriptEnabled: false })
})

test('reload, back-forward cache, and direct section links preserve their positions', async () => {
  await withPage(async (page) => {
    await page.goto(base)
    await page.evaluate(() => scrollBy(0, -220))
    const y = await page.evaluate(() => scrollY)
    await page.reload()
    await page.waitForFunction((previous) => scrollY === previous, y)
    await page.goto(base + '/impressum/')
    await page.evaluate(() => history.back())
    await page.waitForURL(base + '/', { waitUntil: 'commit' })
    await page.waitForFunction((previous) => scrollY === previous, y, { timeout: 5000 })
    const restore = await page.evaluate(() => ({
      persisted: observed.restored,
      reasons: performance.getEntriesByType('navigation')[0].notRestoredReasons?.toJSON(),
    }))
    assert.ok(restore.persisted, JSON.stringify(restore.reasons))

    await page.evaluate(() => { location.hash = 'berlin' })
    await page.waitForFunction(() => {
      const section = document.getElementById('berlin').getBoundingClientRect()
      return section.top <= 1 && section.top >= -1
    })
  }, { viewport: phone, isMobile: true, hasTouch: true })
})

/* Phones. The sheet is one strip there; these are its numbers (STRIP, STRIP_ROWS and STRIP_SLOT in
   src/figure/sheet.ts): the lines each row of a city breaks into, and the lines kept for a second line. */
const strip = {
  lines: { mainz: [1, 3, 3, 2], darmstadt: [2, 2, 2, 3, 3], berlin: [2, 1, 1] },
  slot: { mainz: 3, darmstadt: 3, berlin: 2 },
  edge: 29,
  top: 204,
  under: 28,
}
const near = (a, b, by = 0.75) => Math.abs(a - b) <= by

// The page opens settled: the fonts are there and the fit of the rows has been measured (src/fit.ts).
const settled = () => window.__stage && document.fonts.status === 'loaded'

for (const name of engines) {
  const on = (viewport) => ({ engine: name === 'webkit' ? safari : browser, viewport, isMobile: true, hasTouch: true })
  const open = async (page, path = '') => {
    await page.goto(base + path)
    await page.waitForFunction(settled)
  }

  for (const width of [320, 360, 375, 390, 412, 430]) {
    test(`${name}: at ${width}px the strip fits the window and every row breaks where its tablet expects`, async () => {
      await withPage(async (page) => {
        await open(page)
        const seen = await page.evaluate(() => {
          const box = (el) => el.getBoundingClientRect()
          const out = [...document.querySelectorAll('.fig, .text, .under, .rows > li, .works > li, .links')]
            .filter((el) => box(el).left < -0.5 || box(el).right > innerWidth + 0.5)
            .map((el) => el.className || el.tagName)
          const cities = {}
          for (const id of ['mainz', 'darmstadt', 'berlin']) {
            const section = document.getElementById(id)
            const fig = box(section.querySelector('.fig'))
            const text = box(section.querySelector('.text'))
            const rows = [...section.querySelectorAll('.rows > li')]
            const line = parseFloat(getComputedStyle(rows[0]).lineHeight)
            const plaque = box(section.querySelector('.plaque'))
            cities[id] = {
              lines: rows.map((li) => Math.round(box(li.children[1]).height / line)),
              top: text.top - fig.top,
              left: text.left - fig.left,
              right: fig.right - text.right,
              slot: plaque.height / line,
              under: plaque.top - box(rows.at(-1)).bottom,
              inside: plaque.bottom < fig.bottom,
            }
          }
          const foot = [...document.querySelectorAll('.under li')].filter((li) => box(li).height > 0).map((li) => Math.round(box(li).top))
          return {
            scroll: document.documentElement.scrollWidth,
            inner: innerWidth,
            out,
            cities,
            foot,
            sky: box(document.querySelector('[data-scene=sky]')).height,
            type: parseFloat(getComputedStyle(document.body).fontSize),
            plain: document.documentElement.classList.contains('plain'),
          }
        })
        assert.equal(seen.inner, width)
        assert.equal(seen.plain, false, 'the rows fit their tablets')
        assert.ok(seen.scroll <= width, `the page is ${seen.scroll}px wide`)
        assert.deepEqual(seen.out, [])
        for (const [id, city] of Object.entries(seen.cities)) {
          assert.deepEqual(city.lines, strip.lines[id], `${id} breaks its rows into ${city.lines}`)
          assert.ok(near(city.top, strip.top) && near(city.left, strip.edge) && near(city.right, strip.edge), `${id} ${JSON.stringify(city)}`)
          assert.ok(near(city.slot, strip.slot[id], 0.02) && near(city.under, strip.under) && city.inside, `${id} ${JSON.stringify(city)}`)
        }
        // the links under the sheet stand on one line
        assert.equal(new Set(seen.foot).size, 1, `the foot wraps: ${seen.foot}`)
        // the sky ends on a whole row of its characters
        assert.equal(seen.sky % 10, 0)
        assert.ok(seen.type >= (width >= 360 ? 13 : 11), `the type is ${seen.type}px`)
      }, on({ width, height: 844 }))
    })
  }

  for (const viewport of [phone, { width: 375, height: 667 }, { width: 320, height: 844 }, { width: 320, height: 568 }, { width: 430, height: 932 }]) {
    test(`${name}: a ${viewport.width}x${viewport.height} phone lands on the great circle, whole, with the name under it`, async () => {
      await withPage(async (page) => {
        await open(page)
        const seen = await page.evaluate(() => {
          const box = (selector) => document.querySelector(selector).getBoundingClientRect().toJSON()
          return { fig: box('[data-scene=now]'), name: box('#now-title'), first: box('.works > li'), height: innerHeight, width: innerWidth }
        })
        assert.ok(near(seen.fig.top, 0, 1), `the circle begins at ${seen.fig.top}`)
        assert.ok(seen.fig.left >= 0 && seen.fig.right <= seen.width)
        assert.ok(seen.name.top > seen.fig.bottom - 1 && seen.name.bottom <= seen.height, JSON.stringify(seen))
        // and on a phone of ordinary height the list has begun
        if (viewport.height >= 800) assert.ok(seen.first.bottom <= seen.height, JSON.stringify(seen))
      }, on(viewport))
    })
  }

  test(`${name}: a tapped row has its second line in its one place under the tablet, and nothing on the sheet moves`, async () => {
    await withPage(async (page) => {
      await open(page)
      const state = () => page.evaluate(() => {
        const section = document.getElementById('darmstadt')
        const plaque = section.querySelector('.plaque')
        const rows = section.querySelector('.rows')
        const open = section.querySelector('.rows > li.open')
        return {
          open: open?.dataset.symbol ?? null,
          more: open?.querySelector('.more').textContent ?? null,
          text: plaque.textContent,
          position: getComputedStyle(plaque).position,
          top: plaque.getBoundingClientRect().top,
          bottom: plaque.getBoundingClientRect().bottom,
          under: plaque.getBoundingClientRect().top - rows.getBoundingClientRect().bottom,
          page: [scrollY, document.documentElement.scrollHeight],
          // nothing but the skip link is taken out of the flow of the page to stand at the window's edge
          over: [...document.querySelectorAll('body *')].filter((el) => ['sticky', 'fixed'].includes(getComputedStyle(el).position)).map((el) => el.className),
        }
      })
      const tap = async (selector) => {
        const box = await page.locator(selector).boundingBox()
        await page.touchscreen.tap(box.x + 8, box.y + 8)
      }
      await align(page, '#darmstadt')
      const rest = await state()
      assert.equal(rest.text, '')
      await tap('#darmstadt .rows > li:first-child .when')
      await page.waitForFunction(() => document.querySelector('#darmstadt .rows > li.open'))
      const asked = await state()
      assert.equal(asked.open, 'tuda')
      assert.equal(asked.text, asked.more)
      assert.ok(near(asked.under, strip.under) && asked.top >= 0 && asked.bottom <= phone.height, JSON.stringify(asked))
      assert.deepEqual([asked.position, asked.over, asked.page], ['static', ['skip'], rest.page])
      // a tap on the paper lets the row go; its line stays written
      await page.touchscreen.tap(20, 40)
      await page.waitForFunction(() => !document.querySelector('#darmstadt .rows > li.open'))
      const let_go = await state()
      assert.deepEqual([let_go.text, let_go.page], [asked.text, rest.page])

      // A row low in the window, the place of its second line below the fold: the line is written there and
      // waits there. Nothing comes over the rows, so the link under the finger is the link that is followed.
      await align(page, '#mainz .rows > li[data-symbol=wallet] a', -(phone.height - 27 - 20))
      const before = await state()
      const link = await page.locator('#mainz .rows > li[data-symbol=wallet] a').boundingBox()
      await page.evaluate(() => {
        window.followed = null
        document.addEventListener('click', (e) => {
          followed = e.target.closest('a')?.getAttribute('href') ?? 'no link'
          e.preventDefault()
        }, true)
      })
      await page.touchscreen.tap(link.x + link.width / 2, link.y + link.height / 2)
      await page.waitForFunction(() => window.followed)
      const low = await page.evaluate(() => {
        const plaque = document.querySelector('#mainz .plaque')
        const a = document.querySelector('#mainz .rows > li[data-symbol=wallet] a').getBoundingClientRect()
        return {
          followed,
          top: plaque.getBoundingClientRect().top,
          position: getComputedStyle(plaque).position,
          hit: document.elementFromPoint(a.left + a.width / 2, a.top + a.height / 2)?.tagName,
          y: scrollY,
          height: innerHeight,
        }
      })
      assert.equal(low.followed, 'https://github.com/duozokker/DiscordWallet')
      assert.ok(low.top > low.height && low.position === 'static' && low.hit === 'A' && low.y === before.page[0], JSON.stringify(low))

      // a product: the slot under the list
      await page.reload()
      await page.waitForFunction(() => window.__stage)
      await align(page, '.works', -260)
      const what = await page.locator('.works > li[data-symbol=Tr] .what').boundingBox()
      await page.touchscreen.tap(what.x + what.width / 2, what.y + what.height / 2)
      await page.waitForFunction(() => document.querySelector('.works > li[data-symbol=Tr].open'))
      const product = await page.evaluate(() => ({
        same: document.querySelector('.gloss').textContent === document.querySelector('.works > li.open .more').textContent,
        position: getComputedStyle(document.querySelector('.gloss')).position,
        url: location.pathname,
      }))
      assert.deepEqual(product, { same: true, position: 'static', url: '/' })
    }, on(phone))
  })

  test(`${name}: a phone on its side has no sideways scroll and still shows the name`, async () => {
    await withPage(async (page) => {
      await open(page)
      const seen = await page.evaluate(() => ({
        scroll: document.documentElement.scrollWidth,
        fig: document.querySelector('[data-scene=now]').getBoundingClientRect().toJSON(),
        name: document.getElementById('now-title').getBoundingClientRect().toJSON(),
      }))
      assert.ok(seen.scroll <= 667 && seen.fig.left >= 0 && seen.fig.right <= 667, JSON.stringify(seen))
      // the window is lower than the circle: the visit begins far enough down to show the name under it
      assert.ok(seen.name.top >= 0 && seen.name.bottom <= 375 && seen.fig.bottom > 0, JSON.stringify(seen))
    }, on({ width: 667, height: 375 }))
  })
}

test('a finger rings the cathedral bell and draws a wire in the great circle', async () => {
  await withPage(async (page) => {
    await page.goto(base)
    await page.waitForFunction(() => window.__stage)
    // the cathedral stands under the tablet and the lines kept for a second line
    await align(page, '#mainz .plaque', -160)
    await page.locator('[data-scene=mainz] pre.live').waitFor()
    const plaque = await page.locator('#mainz .plaque').boundingBox()
    await page.touchscreen.tap(100, plaque.y + plaque.height + 110)
    await page.waitForFunction(() => observed.strikes === 1)

    // press a vessel, hold, and draw to the next: a touch that is held is the circuit's, not the page's
    await align(page, '[data-scene=now]')
    const labels = '[data-scene=now] .labels.live'
    await page.locator(`${labels} [data-symbol=Sb]`).waitFor()
    const a = await point(page, `${labels} [data-symbol=Sb]`)
    const b = await point(page, `${labels} [data-symbol=Ar]`)
    const y = await page.evaluate(() => scrollY)
    const cdp = await page.context().newCDPSession(page)
    const touch = (type, at) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: at ? [{ x: at.x, y: at.y }] : [] })
    await touch('touchStart', a)
    await delay(500)
    for (let i = 1; i <= 12; i++) {
      await touch('touchMove', { x: a.x + ((b.x - a.x) * i) / 12, y: a.y + ((b.y - a.y) * i) / 12 })
      await delay(20)
    }
    await touch('touchEnd')
    await page.waitForFunction(() => location.hash === '#12', null, { timeout: 6500 })
    assert.equal(await page.evaluate(() => scrollY), y)
  }, { viewport: phone, isMobile: true, hasTouch: true })
})

test('type larger than the tablets were drawn for gives the composition up: nothing clipped, nothing overlapping', async () => {
  // Chromium's minimum font size, at about twice the 14.4px the page sets at this width
  const large = await chromium.launch({
    channel: 'chromium',
    executablePath: process.env.BROWSER_EXECUTABLE,
    args: ['--blink-settings=minimumFontSize=29,minimumLogicalFontSize=29'],
  })
  try {
    await withPage(async (page) => {
      await page.goto(base)
      await page.waitForFunction(() => document.documentElement.classList.contains('plain'), null, { timeout: 5000 })
      const seen = await page.evaluate(() => {
        const box = (el) => el.getBoundingClientRect()
        const cities = {}
        for (const id of ['mainz', 'darmstadt', 'berlin']) {
          const section = document.getElementById(id)
          const text = section.querySelector('.text')
          const fig = section.querySelector('.fig')
          cities[id] = {
            // the text stands over the figure, in the order of the page, and ends before it begins
            order: getComputedStyle(text).position === 'static' && box(text).bottom <= box(fig).top + 0.5,
            title: box(section.querySelector('h2')).height > 20,
            // every second line is in sight under its row, whole; the slot for one is gone
            lines: [...section.querySelectorAll('.more')].every((more) => getComputedStyle(more).clipPath === 'none' && box(more).height > 20 && more.scrollHeight <= more.clientHeight + 1),
            slot: getComputedStyle(section.querySelector('.plaque')).display,
            // one thing under the other: no element of the list reaches into the next
            stacked: [...section.querySelectorAll('.rows > li')].every((li, i, all) => i === 0 || box(li).top >= box(all[i - 1]).bottom - 0.5),
          }
        }
        const out = [...document.querySelectorAll('.text, .text *, .under *')]
          .filter((el) => box(el).width > 0 && (box(el).left < -0.5 || box(el).right > innerWidth + 0.5))
          .map((el) => `${el.tagName} ${el.textContent.slice(0, 20)}`)
        return { cities, out, scroll: document.documentElement.scrollWidth, type: parseFloat(getComputedStyle(document.querySelector('.rows > li')).fontSize) }
      })
      assert.ok(seen.type >= 29, `the type is ${seen.type}px`)
      for (const [id, city] of Object.entries(seen.cities)) {
        assert.deepEqual(city, { order: true, title: true, lines: true, slot: 'none', stacked: true }, id)
      }
      assert.deepEqual(seen.out, [])
      assert.ok(seen.scroll <= phone.width, `the page is ${seen.scroll}px wide`)
    }, { engine: large, viewport: phone, isMobile: true, hasTouch: true })
  } finally {
    await large.close()
  }
})

