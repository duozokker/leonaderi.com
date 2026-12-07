// Run after npm run build with Playwright and its Chromium installed:
// NODE_PATH=/path/to/node_modules node --test tools/site.browser.cjs
const assert = require('node:assert/strict')
const { once } = require('node:events')
const { readFile } = require('node:fs/promises')
const { createServer } = require('node:http')
const { extname, join } = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const { after, before, test } = require('node:test')
const { chromium } = require('playwright')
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

let browser
before(async () => {
  await readFile(join(dist, 'index.html'))
  server.listen(5460, '127.0.0.1')
  await once(server, 'listening')
  browser = await chromium.launch({
    channel: 'chromium',
    executablePath: process.env.BROWSER_EXECUTABLE,
    ignoreDefaultArgs: ['--disable-back-forward-cache'],
  })
})
after(async () => {
  await browser?.close()
  server.close()
})

async function withPage(run, options = {}) {
  const page = await browser.newPage({ viewport: desktop, reducedMotion: 'reduce', ...options })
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
