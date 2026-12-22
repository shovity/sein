// Chrome Web Store images of the current build: release/screenshots/*.png.
//
//   yarn screenshots              every image
//   yarn screenshots notes menu   only these (names below)
//
// The real app/ runs in headless Chrome (the installed one, or CHROME_PATH), served over http, with a stand-in for
// the chrome.* APIs and the same demo notes and bookmarks every time, so the images show the build as it is and
// change only when the UI does. Screenshots are 1280x800 (the store's size); the promo tiles are 440x280 and
// 1400x560. Build first (yarn build): the bundles in app/js are what is shown.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, normalize } from 'node:path'
import puppeteer from 'puppeteer-core'

const ROOT = join(import.meta.dirname, '..')
const APP = join(ROOT, 'app')
const OUT = join(ROOT, 'release', 'screenshots')
const W = 1280
const H = 800

const CHROMES = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
].filter(Boolean)

// --- Demo data ---------------------------------------------------------------------------------------------------

const NOW = Date.UTC(2026, 11, 22, 9, 0)
const MIN = 60 * 1000

const note = (id, workspace, x, y, w, h, msg, status = 'default', ago = 0) => ({
  id: `demo${id}`,
  msg,
  x,
  y,
  w,
  h,
  workspace,
  status,
  updatedAt: NOW - ago * MIN,
  editedAt: NOW - ago * MIN,
})

const NOTES = [
  note(
    1,
    0,
    70,
    80,
    330,
    210,
    '<b>This week</b><div>☐ Ship the quarterly report</div><div>☑ Book flights to Lisbon</div><div>☐ Review the design deck</div><div>☐ Call the dentist</div>',
    'primary',
    5,
  ),
  note(
    2,
    0,
    430,
    80,
    300,
    150,
    '<b>Reading list</b><div>The Pragmatic Programmer</div><div>Deep Work, Cal Newport</div><div>A Philosophy of Software Design</div>',
    'success',
    40,
  ),
  note(
    3,
    0,
    760,
    80,
    310,
    120,
    '<b>Groceries</b><div>Oat milk, eggs, basil, lemons</div><div>Coffee beans (medium roast)</div>',
    'default',
    90,
  ),
  note(
    4,
    0,
    430,
    260,
    360,
    170,
    '<b>Ideas</b><div>A weekend workshop on watercolor</div><div>Plant herbs on the balcony</div><div>Learn the first three chords on guitar</div>',
    'danger',
    120,
  ),
  note(
    5,
    0,
    70,
    320,
    330,
    110,
    '#mono<div>ssh deploy@staging</div><div>yarn build &amp;&amp; yarn test</div>',
    'default',
    200,
  ),
  note(
    6,
    1,
    100,
    100,
    320,
    140,
    '<b>Trip plan</b><div>Day 1: Alfama, tram 28</div><div>Day 2: Sintra</div>',
    'primary',
    300,
  ),
  note(7, 1, 460, 100, 300, 120, '<b>Meeting notes</b><div>Launch moved to March</div>', 'default', 500),
]

const site = (url, title) => ({ url, title })

const TOP_SITES = [
  site('https://mail.example.com/', 'Mail'),
  site('https://calendar.example.com/', 'Calendar'),
  site('https://docs.example.com/', 'Docs'),
  site('https://news.example.org/', 'News'),
  site('https://music.example.net/', 'Music'),
  site('https://maps.example.com/', 'Maps'),
  site('https://weather.example.org/', 'Weather'),
  site('https://translate.example.com/', 'Translate'),
]

const BOOKMARKS = [
  {
    id: '0',
    title: '',
    children: [
      {
        id: '1',
        parentId: '0',
        title: 'Bookmarks bar',
        children: [
          site('https://wiki.example.org/', 'Wiki'),
          site('https://recipes.example.com/', 'Recipes'),
          {
            id: '10',
            parentId: '1',
            title: 'Work',
            children: [
              site('https://tracker.example.com/', 'Issue tracker'),
              site('https://ci.example.com/', 'Build status'),
              site('https://design.example.com/', 'Design files'),
            ],
          },
          {
            id: '11',
            parentId: '1',
            title: 'Travel',
            children: [site('https://flights.example.com/', 'Flights'), site('https://hotels.example.com/', 'Hotels')],
          },
        ],
      },
    ],
  },
]

const local = Object.fromEntries(NOTES.map((n) => [`note_${n.id}`, n]))

// --- Server ------------------------------------------------------------------------------------------------------

const TYPES = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4',
}
const COLORS = ['#e8590c', '#1c7ed6', '#2f9e44', '#ae3ec9', '#f08c00', '#0c8599', '#e03131', '#5f3dc4']

// A letter icon per site, in place of Chrome's favicon cache (_favicon/).
const favicon = (pageUrl) => {
  const host = (() => {
    try {
      return new URL(pageUrl).hostname
    } catch {
      return '?'
    }
  })()
  const name = host.split('.')[0]
  const color = COLORS[[...host].reduce((sum, c) => sum + c.charCodeAt(0), 0) % COLORS.length]
  return `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" rx="7" fill="${color}"/><text x="16" y="22" font-family="Segoe UI, Arial" font-size="17" font-weight="600" fill="#fff" text-anchor="middle">${name[0].toUpperCase()}</text></svg>`
}

const PROMO = (w, h) => `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
  html, body { margin: 0; width: ${w}px; height: ${h}px; overflow: hidden; font-family: 'Segoe UI', system-ui, sans-serif; }
  body { background: url(/img/w0.jpg) center / cover; display: flex; align-items: center; }
  .shade { position: absolute; inset: 0; background: linear-gradient(90deg, rgba(10,12,20,.78), rgba(10,12,20,.25) 70%, rgba(10,12,20,0)); }
  .text { position: relative; padding-left: ${Math.round(h * 0.16)}px; color: #fff; }
  .name { font-size: ${Math.round(h * 0.26)}px; font-weight: 700; letter-spacing: ${Math.round(
  h * 0.012,
)}px; line-height: 1; }
  .tag { margin-top: ${Math.round(h * 0.05)}px; font-size: ${Math.round(
  h * 0.075,
)}px; opacity: .92; max-width: ${Math.round(w * 0.55)}px; line-height: 1.3; }
</style></head><body><div class="shade"></div><div class="text"><div class="name">SEIN</div>
  <div class="tag">A calm new tab: wallpapers, bookmarks and sticky notes</div></div></body></html>`

const serve = () =>
  new Promise((resolve) => {
    const server = createServer((req, res) => {
      const url = new URL(req.url, 'http://localhost')

      if (url.pathname.startsWith('/_favicon/')) {
        res.writeHead(200, { 'content-type': TYPES['.svg'] })
        return res.end(favicon(url.searchParams.get('pageUrl')))
      }

      const promo = url.pathname.match(/^\/__promo-(\d+)x(\d+)\.html$/)

      if (promo) {
        res.writeHead(200, { 'content-type': TYPES['.html'] })
        return res.end(PROMO(+promo[1], +promo[2]))
      }

      const path = normalize(join(APP, decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname)))

      if (!path.startsWith(APP) || !existsSync(path)) {
        res.writeHead(404)
        return res.end()
      }

      res.writeHead(200, { 'content-type': TYPES[extname(path)] || 'application/octet-stream' })
      res.end(readFileSync(path))
    })

    server.listen(0, '127.0.0.1', () => resolve(server))
  })

// --- The chrome.* stand-in, run in the page before its scripts --------------------------------------------------

function installChrome({ origin, local, topSites, bookmarks, now }) {
  // Same wallpaper and layout every run.
  let seed = 7
  Math.random = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646
  const RealDate = Date
  const offset = now - RealDate.now()
  // eslint-disable-next-line no-global-assign
  Date = class extends RealDate {
    constructor(...args) {
      super(...(args.length ? args : [RealDate.now() + offset]))
    }
    static now() {
      return RealDate.now() + offset
    }
  }

  const clone = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)))
  const data = clone(local)
  const event = () => {
    const listeners = []
    return { addListener: (fn) => listeners.push(fn), removeListener: () => {}, listeners }
  }
  const onChanged = event()
  const done = (value, callback) => {
    callback?.(value)
    return Promise.resolve(value)
  }
  const pick = (keys) => {
    if (keys == null) return clone(data)
    const list = Array.isArray(keys) ? keys : typeof keys === 'string' ? [keys] : Object.keys(keys)
    const out = {}
    for (const key of list) {
      if (key in data) out[key] = clone(data[key])
      else if (typeof keys === 'object' && !Array.isArray(keys)) out[key] = clone(keys[key])
    }
    return out
  }

  window.chrome = {
    runtime: { id: 'demo', getURL: (path) => origin + path },
    storage: {
      onChanged,
      local: {
        get: (keys, callback) => done(pick(keys), callback),
        getKeys: (callback) => done(Object.keys(data), callback),
        set: (items, callback) => {
          Object.assign(data, clone(items))
          return done(undefined, callback)
        },
        remove: (keys, callback) => {
          for (const key of [].concat(keys)) delete data[key]
          return done(undefined, callback)
        },
      },
    },
    topSites: { get: (callback) => done(clone(topSites), callback) },
    bookmarks: new Proxy(
      { getTree: (callback) => done(clone(bookmarks), callback) },
      { get: (target, name) => target[name] || (target[name] = event()) },
    ),
    tabs: {
      getCurrent: (callback) => done({ id: 1 }, callback),
      getZoom: (...args) => done(1, typeof args.at(-1) === 'function' ? args.at(-1) : undefined),
      update: (...args) => done({}, typeof args.at(-1) === 'function' ? args.at(-1) : undefined),
      create: (...args) => done({}, typeof args.at(-1) === 'function' ? args.at(-1) : undefined),
    },
  }
}

// --- Shots -------------------------------------------------------------------------------------------------------

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// Each shot in a context of its own: a fresh profile (localStorage, IndexedDB), like the chrome.* stand-in.
const openApp = async (browser, origin) => {
  const context = await browser.createBrowserContext()
  const page = await context.newPage()
  await page.setViewport({ width: W, height: H, deviceScaleFactor: 1 })
  await page.evaluateOnNewDocument(installChrome, {
    origin,
    local,
    topSites: TOP_SITES,
    bookmarks: BOOKMARKS,
    now: NOW,
  })
  const problems = []
  page.on('pageerror', (error) => problems.push(error.message))
  page.on(
    'console',
    (msg) => msg.type() === 'error' && !/Failed to load resource/.test(msg.text()) && problems.push(msg.text()),
  )
  page.on(
    'response',
    (res) =>
      res.status() >= 400 && !res.url().endsWith('/favicon.ico') && problems.push(`${res.status()} ${res.url()}`),
  )
  await page.goto(`${origin}/index.html`, { waitUntil: 'load' })
  await page.waitForSelector('.note-editor')
  // The wallpaper video, else its poster after a while.
  await page
    .waitForFunction(() => performance.getEntriesByName('sein:video-playing').length, { timeout: 4000 })
    .catch(() => {})
  await page.mouse.move(W / 2, H - 5)
  await sleep(1200)
  page.problems = problems
  return page
}

// Right click on the empty background, at a point no note covers.
const openMenu = async (page, x = 980, y = 420) => {
  await page.mouse.click(x, y, { button: 'right' })
  await page.waitForSelector('#menu_click.open')
  await sleep(400)
}

const SHOTS = {
  notes: async () => {},
  menu: async (page) => openMenu(page),
  palette: async (page) => {
    await page.keyboard.down('Control')
    await page.keyboard.press('KeyP')
    await page.keyboard.up('Control')
    await page.waitForSelector('#palette.open, #palette_input:focus')
    await sleep(500)
  },
  bookmarks: async (page) => {
    await page.mouse.move(W - 2, H / 2, { steps: 5 })
    await sleep(300)
    await page.mouse.move(W - 120, H / 2, { steps: 5 })
    await sleep(900)
  },
  settings: async (page) => {
    await openMenu(page)
    await page.click('#menu_settings')
    await page.waitForSelector('#setting.open')
    await sleep(700)
  },
}

const FILES = {
  notes: '1-notes',
  menu: '2-menu',
  palette: '3-palette',
  bookmarks: '4-bookmarks',
  settings: '5-settings',
}
const PROMOS = [
  [440, 280],
  [1400, 560],
]

const main = async () => {
  const wanted = process.argv.slice(2)
  const names = wanted.length ? wanted : [...Object.keys(SHOTS), 'promo']
  const unknown = names.filter((name) => !SHOTS[name] && name !== 'promo')

  if (unknown.length) {
    console.error(`Unknown: ${unknown.join(', ')}. Names: ${Object.keys(SHOTS).join(', ')}, promo`)
    process.exit(1)
  }

  const executablePath = CHROMES.find((path) => existsSync(path))

  if (!executablePath) {
    console.error('No Chrome found: set CHROME_PATH')
    process.exit(1)
  }

  mkdirSync(OUT, { recursive: true })

  // A full run leaves only its own images, none from an older layout.
  if (!wanted.length) {
    readdirSync(OUT)
      .filter((file) => file.endsWith('.png'))
      .forEach((file) => rmSync(join(OUT, file)))
  }

  const server = await serve()
  const origin = `http://127.0.0.1:${server.address().port}`
  const browser = await puppeteer.launch({
    executablePath,
    headless: true,
    args: ['--autoplay-policy=no-user-gesture-required', '--hide-scrollbars', '--force-color-profile=srgb'],
  })
  let failed = false

  try {
    for (const name of names.filter((n) => SHOTS[n])) {
      const page = await openApp(browser, origin)
      await SHOTS[name](page)
      const path = join(OUT, `${FILES[name]}.png`)
      await page.screenshot({ path })
      console.log(`✓ ${path} (${W}x${H})`)

      if (page.problems.length) {
        failed = true
        console.log(`  ! errors on the page:\n    ${page.problems.join('\n    ')}`)
      }

      await page.browserContext().close()
    }

    if (names.includes('promo')) {
      for (const [w, h] of PROMOS) {
        const page = await browser.newPage()
        await page.setViewport({ width: w, height: h, deviceScaleFactor: 1 })
        await page.goto(`${origin}/__promo-${w}x${h}.html`, { waitUntil: 'networkidle0' })
        const path = join(OUT, `promo-${w}x${h}.png`)
        await page.screenshot({ path })
        console.log(`✓ ${path} (${w}x${h})`)
        await page.close()
      }
    }
  } finally {
    await browser.close()
    server.close()
  }

  if (failed) process.exit(1)
}

main()
