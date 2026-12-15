import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { vi } from 'vitest'
import { createFakeChrome } from './fakeChrome'
import { createFakeFetch } from './fakeFetch'
import { NOW } from './fixtures'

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

// Listeners added during a boot survive into the next boot in the same test file (window, document and
// <html> outlive a boot), so every addEventListener call is tracked and undone by cleanupApp.
let trackedListeners = []
let originalAddEventListener = null

const trackListeners = () => {
  originalAddEventListener = window.EventTarget.prototype.addEventListener
  window.EventTarget.prototype.addEventListener = function (...args) {
    trackedListeners.push([this, args])
    return originalAddEventListener.apply(this, args)
  }
}

// Browsers expose elements with an id as `window.<id>` and the app relies on it; jsdom under Vitest does not.
// Getters are defined synchronously whenever an element with an id enters the page or gets an id.
let exposedIds = []
let restoreIdHooks = []

const exposeIds = (root) => {
  if (!root || root.nodeType !== 1) {
    return
  }

  const els = [...root.querySelectorAll('[id]')]

  if (root.id) {
    els.push(root)
  }

  for (const { id } of els) {
    if (!Object.getOwnPropertyDescriptor(window, id)) {
      Object.defineProperty(window, id, { configurable: true, get: () => document.getElementById(id) ?? undefined })
      exposedIds.push(id)
    }
  }
}

const hook = (proto, name, after) => {
  const descriptor = Object.getOwnPropertyDescriptor(proto, name)
  const original = descriptor.value

  proto[name] = function (...args) {
    const result = original.apply(this, args)
    after(this, args)
    return result
  }

  restoreIdHooks.push(() => Object.defineProperty(proto, name, descriptor))
}

const hookSetter = (proto, name) => {
  const descriptor = Object.getOwnPropertyDescriptor(proto, name)

  Object.defineProperty(proto, name, {
    ...descriptor,
    set(value) {
      descriptor.set.call(this, value)
      exposeIds(this)
    },
  })

  restoreIdHooks.push(() => Object.defineProperty(proto, name, descriptor))
}

const watchIds = () => {
  const { Node, Element } = window

  hook(Node.prototype, 'appendChild', (_, [node]) => exposeIds(node))
  hook(Node.prototype, 'insertBefore', (_, [node]) => exposeIds(node))
  hook(Node.prototype, 'replaceChild', (_, [node]) => exposeIds(node))
  hook(Element.prototype, 'setAttribute', (el, [name]) => name.toLowerCase() === 'id' && exposeIds(el))
  hook(Element.prototype, 'insertAdjacentHTML', (el) => exposeIds(el.parentElement || el))
  hookSetter(Element.prototype, 'innerHTML')
  hookSetter(Element.prototype, 'id')

  exposeIds(document.body)
}

const unwatchIds = () => {
  for (const restore of restoreIdHooks.reverse()) {
    restore()
  }

  for (const id of exposedIds) {
    delete window[id]
  }

  restoreIdHooks = []
  exposedIds = []
}

const teardown = () => {
  if (originalAddEventListener) {
    window.EventTarget.prototype.addEventListener = originalAddEventListener
    originalAddEventListener = null
  }

  for (const [target, args] of trackedListeners) {
    target.removeEventListener(...args)
  }

  trackedListeners = []
  unwatchIds()
  delete globalThis.chrome
  delete globalThis.fetch
}

// Called after each test (test/helpers/setup.js).
export const cleanupApp = () => {
  teardown()
  vi.useRealTimers()
  vi.restoreAllMocks()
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
  // A second boot in one test acts like reopening the tab: storage is reseeded, mocks the test set stay.
  teardown()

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

  trackListeners()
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

    async pasteInNote(id, html) {
      const editor = resolveTarget(`[note-editor-id="${id}"]`)
      editor.innerHTML = html
      editor.dispatchEvent(new window.Event('paste', { bubbles: true }))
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
