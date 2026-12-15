import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { vi } from 'vitest'
import { createFakeChrome } from './fakeChrome'
import { createFakeFetch } from './fakeFetch'
import { NOW, resetNoteIds } from './fixtures'

const INDEX_HTML = readFileSync(resolve(process.cwd(), 'app/index.html'), 'utf8')
const BODY_HTML = INDEX_HTML.match(/<body[^>]*>([\s\S]*)<\/body>/)[1].replace(/<script[\s\S]*?<\/script>/g, '')

const FAKED_TIMERS = [
  'setTimeout',
  'clearTimeout',
  'setInterval',
  'clearInterval',
  'Date',
  'requestAnimationFrame',
  'cancelAnimationFrame',
]

// Listeners the app adds to `window` survive between boots in one test file, so they are tracked and removed.
let windowListeners = []
let originalAddEventListener = null

const trackWindowListeners = () => {
  originalAddEventListener = window.addEventListener
  window.addEventListener = function (...args) {
    windowListeners.push(args)
    return originalAddEventListener.apply(this, args)
  }
}

export const cleanupApp = () => {
  for (const args of windowListeners) {
    window.removeEventListener(...args)
  }

  windowListeners = []
  idObserver?.disconnect()
  idObserver = null

  if (originalAddEventListener) {
    window.addEventListener = originalAddEventListener
    originalAddEventListener = null
  }

  vi.useRealTimers()
  vi.restoreAllMocks()
  delete globalThis.chrome
  delete globalThis.fetch
}

// Browsers expose elements with an id as `window.<id>` and the app relies on it; jsdom under Vitest does not.
const exposeIds = (root) => {
  const els = root.querySelectorAll ? [...root.querySelectorAll('[id]')] : []

  if (root.id) {
    els.push(root)
  }

  for (const { id } of els) {
    if (!Object.getOwnPropertyDescriptor(window, id)) {
      Object.defineProperty(window, id, { configurable: true, get: () => document.getElementById(id) ?? undefined })
    }
  }
}

let idObserver = null

const watchIds = () => {
  exposeIds(document.body)
  idObserver = new window.MutationObserver((mutations) => {
    for (const m of mutations) {
      m.addedNodes.forEach((node) => node.nodeType === 1 && exposeIds(node))
    }
  })
  idObserver.observe(document.body, { childList: true, subtree: true })
}

const resolveTarget = (target) => {
  const el = typeof target === 'string' ? document.querySelector(target) : target

  if (!el) {
    throw new Error(`bootApp: no element for ${target}`)
  }

  return el
}

const placeCaretAtEnd = (el) => {
  const range = document.createRange()
  range.selectNodeContents(el)
  range.collapse(false)

  const sel = window.getSelection()
  sel.removeAllRanges()
  sel.addRange(range)
}

/**
 * Boot the real app (src/index.js) against the markup of app/index.html, with fake chrome and fetch.
 */
export const bootApp = async ({
  localStorage: seedLocalStorage = {},
  chromeLocal = {},
  topSites,
  bookmarkTree,
  fetch: fetchOptions,
  viewport = { w: 1600, h: 900 },
} = {}) => {
  cleanupApp()
  resetNoteIds()

  vi.useFakeTimers({ now: NOW, toFake: FAKED_TIMERS })
  vi.resetModules()

  window.localStorage.clear()

  for (const [key, value] of Object.entries(seedLocalStorage)) {
    window.localStorage[key] = JSON.stringify(value)
  }

  // A new <body> drops the listeners a previous boot attached to the old one.
  const body = document.createElement('body')
  body.innerHTML = BODY_HTML
  document.documentElement.replaceChild(body, document.body)

  Object.defineProperty(document.documentElement, 'clientWidth', { configurable: true, value: viewport.w })
  Object.defineProperty(document.documentElement, 'clientHeight', { configurable: true, value: viewport.h })

  const chrome = createFakeChrome({ local: chromeLocal, topSites, bookmarkTree })
  const fetch = createFakeFetch(fetchOptions)

  globalThis.chrome = chrome
  globalThis.fetch = fetch
  window.alert = vi.fn()

  trackWindowListeners()
  watchIds()

  const flush = async () => {
    for (let i = 0; i < 20; i++) {
      await vi.advanceTimersByTimeAsync(0)
    }
  }

  const advance = async (ms) => {
    await vi.advanceTimersByTimeAsync(ms)
    await flush()
  }

  const app = {
    chrome,
    fetch,
    flush,
    advance,

    async click(target) {
      resolveTarget(target).dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
      await flush()
    },

    async typeInNote(id, html, key = 'a') {
      const editor = resolveTarget(`[note-editor-id="${id}"]`)
      editor.innerHTML = html
      placeCaretAtEnd(editor)
      editor.dispatchEvent(new window.KeyboardEvent('keyup', { key, bubbles: true }))
      await flush()
    },

    async mouse(type, target, { clientX = 0, clientY = 0, buttons = 0 } = {}) {
      const el = target ? resolveTarget(target) : window
      el.dispatchEvent(new window.MouseEvent(type, { bubbles: true, clientX, clientY, buttons }))
      await flush()
    },

    noteEl: (id) => document.getElementById(`noteid_${id}`),

    renderedNoteIds: () => [...document.querySelectorAll('#note_box .note')].map((el) => el.id.replace(/^noteid_/, '')),

    storedNotes: () => chrome.storage.local.data.notes ?? [],

    ls(key) {
      const raw = window.localStorage[key]
      return raw === undefined ? undefined : JSON.parse(raw)
    },
  }

  await import('../../src/index.js')
  await flush()

  return app
}
