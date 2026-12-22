import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { vi } from 'vitest'
import { createFakeChrome } from './fakeChrome'
import { createFakeFetch } from './fakeFetch'
import { createFakeIndexedDB } from './fakeIndexedDB'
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
// Under Vitest, `window.addEventListener` is a bound copy on the global object, not the EventTarget prototype
// method, so both are wrapped.
let trackedListeners = []
let restoreListenerHooks = []

const wrapAddEventListener = (owner, getTarget) => {
  const original = owner.addEventListener

  owner.addEventListener = function (...args) {
    trackedListeners.push([getTarget(this), args])
    return original.apply(this, args)
  }

  restoreListenerHooks.push(() => {
    owner.addEventListener = original
  })
}

const trackListeners = () => {
  wrapAddEventListener(window.EventTarget.prototype, (self) => self)

  if (Object.prototype.hasOwnProperty.call(window, 'addEventListener')) {
    wrapAddEventListener(window, () => window)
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

// jsdom has no URL.createObjectURL, and has no indexedDB. The originals are put back on teardown.
let restoreGlobals = null

const installGlobals = (idb, objectUrls) => {
  const original = {
    createObjectURL: Object.getOwnPropertyDescriptor(URL, 'createObjectURL'),
    revokeObjectURL: Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL'),
    indexedDB: Object.getOwnPropertyDescriptor(globalThis, 'indexedDB'),
  }
  let count = 0

  URL.createObjectURL = (blob) => {
    const url = `blob:sein/${++count}`
    objectUrls.set(url, blob)
    return url
  }
  URL.revokeObjectURL = () => {}
  Object.defineProperty(globalThis, 'indexedDB', { configurable: true, writable: true, value: idb })

  restoreGlobals = () => {
    for (const [target, name] of [
      [URL, 'createObjectURL'],
      [URL, 'revokeObjectURL'],
      [globalThis, 'indexedDB'],
    ]) {
      if (original[name]) {
        Object.defineProperty(target, name, original[name])
      } else {
        delete target[name]
      }
    }
  }
}

const teardown = () => {
  restoreGlobals?.()
  restoreGlobals = null

  for (const restore of restoreListenerHooks.reverse()) {
    restore()
  }

  restoreListenerHooks = []

  for (const [target, args] of trackedListeners) {
    target.removeEventListener(...args)
  }

  trackedListeners = []
  unwatchIds()
  delete globalThis.chrome
  delete globalThis.fetch
  delete window.sein_boot
}

// Called after each test (test/helpers/setup.js).
export const cleanupApp = () => {
  // Mocks first: a spy on a harness stub must restore before teardown removes the stub.
  vi.restoreAllMocks()
  teardown()
  vi.useRealTimers()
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
 * Make the next <input type="file">.click() the app makes "choose" `file` (a window.File).
 */
export const stubFilePicker = (file) =>
  vi.spyOn(window.HTMLInputElement.prototype, 'click').mockImplementation(function () {
    Object.defineProperty(this, 'files', { configurable: true, value: [file] })
    this.dispatchEvent(new window.Event('change'))
  })

/**
 * Boot the real app (src/index.js) against the markup of app/index.html, with fake chrome and fetch.
 */
export const bootApp = async ({
  localStorage: seedLocalStorage = {},
  rawLocalStorage = {},
  chromeLocal = {},
  media,
  images,
  topSites,
  bookmarkTree,
  fetch: fetchOptions,
  viewport = { w: 1600, h: 900 },
  beforeImport,
} = {}) => {
  // A second boot in one test acts like reopening the tab: storage is reseeded, mocks the test set stay.
  teardown()

  vi.useFakeTimers({ now: NOW, toFake: FAKED_TIMERS })
  vi.resetModules()

  window.localStorage.clear()

  for (const [key, value] of Object.entries(seedLocalStorage)) {
    window.localStorage[key] = JSON.stringify(value)
  }

  // Strings written as-is, e.g. to seed a corrupted value.
  for (const [key, value] of Object.entries(rawLocalStorage)) {
    window.localStorage[key] = value
  }

  // A new <body> drops the listeners a previous boot attached to the old one.
  const body = document.createElement('body')
  body.innerHTML = BODY_HTML
  document.documentElement.replaceChild(body, document.body)

  Object.defineProperty(document.documentElement, 'clientWidth', { configurable: true, value: viewport.w })
  Object.defineProperty(document.documentElement, 'clientHeight', { configurable: true, value: viewport.h })

  const chrome = createFakeChrome({ local: chromeLocal, topSites, bookmarkTree })
  const fetch = createFakeFetch(fetchOptions)

  // Seeded only when a test gives media or images, so the app's own upgrade path runs otherwise.
  // Images live in the version 2 schema, so seeding them makes the database version 2.
  const seededStores = {}

  if (media) {
    seededStores.media = new Map(Object.entries(media).map(([slot, value]) => [Number(slot), value]))
  }

  if (images) {
    seededStores.images = new Map(Object.entries(images))
    // A version 2 database has both stores, whatever the test seeds.
    seededStores.media ??= new Map()
  }

  const idb = createFakeIndexedDB(media || images ? { sein: seededStores } : {}, images ? { sein: 2 } : {})
  const objectUrls = new Map()
  installGlobals(idb, objectUrls)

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
    objectUrls,
    flush,
    advance,

    // The fake indexedDB itself (connections, closeAbnormally).
    indexedDB: idb,

    // The Map behind the sein/images object store (undefined until it exists).
    get images() {
      return idb.stores.sein?.images
    },

    // The Map behind the sein/media object store (undefined until the app creates it).
    get idb() {
      return idb.stores.sein?.media
    },

    async click(target) {
      resolveTarget(target).dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
      await flush()
    },

    // Open the click menu (the context menu of the empty background) at the mouse position (x, y).
    async openMenu(clientX = 100, clientY = 100) {
      const domEvent = new window.MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        clientX,
        clientY,
        button: 2,
      })
      resolveTarget('#wall_video').dispatchEvent(domEvent)
      await flush()
    },

    // Open the click menu and click one of its items (a selector).
    async menu(item, clientX, clientY) {
      await app.openMenu(clientX, clientY)
      await app.click(item)
    },

    // Open the settings panel through the click menu and click one of its items (a selector).
    async setting(item) {
      await app.menu('#menu_settings')
      await app.click(item)
    },

    // Switch this tab to `workspace` (-1 for the trash) through the click menu.
    async switchWorkspace(workspace) {
      await app.menu(`[click-emit="menu_workspace:${workspace}"]`)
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

    async mouse(type, target, { clientX = 0, clientY = 0, buttons = 0, button = 0 } = {}) {
      const el = target ? resolveTarget(target) : window
      const event = new window.MouseEvent(type, { bubbles: true, clientX, clientY, buttons, button })
      // Chrome sets the legacy `which` to button + 1 (the app checks which === 3 for right click); jsdom does not.
      Object.defineProperty(event, 'which', { value: button + 1 })
      el.dispatchEvent(event)
      await flush()
    },

    // Wait for work jsdom runs outside the fake timers (FileReader), up to `rounds` real event-loop turns.
    async waitFor(predicate, rounds = 50) {
      for (let i = 0; i < rounds && !predicate(); i++) {
        await new Promise((resolve) => setImmediate(resolve))
        await flush()
      }

      if (!predicate()) {
        throw new Error('waitFor: condition not met')
      }
    },

    // On-screen position of a note from its CSS transform. Parsed, not compared as a string: jsdom shortens
    // `translate(10px, 0px)` to `translate(10px)`.
    notePosition(id) {
      const match = document
        .getElementById(`noteid_${id}`)
        .style.transform.match(/translate\(([-\d.]+)px(?:,\s*([-\d.]+)px)?\)/)
      return { x: +match[1], y: +(match[2] ?? 0) }
    },

    noteEl: (id) => document.getElementById(`noteid_${id}`),

    renderedNoteIds: () => [...document.querySelectorAll('#note_box .note')].map((el) => el.id.replace(/^noteid_/, '')),

    storedNotes: () =>
      Object.entries(chrome.storage.local.data)
        .filter(([key]) => key.startsWith('note_'))
        .map(([, note]) => note),

    ls(key) {
      const raw = window.localStorage[key]
      return raw === undefined ? undefined : JSON.parse(raw)
    },
  }

  // Lets a test spy on the fake chrome before the app starts.
  beforeImport?.(chrome)

  await import('../../src/index.js')
  await flush()

  return app
}
