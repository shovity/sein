// Checks that the test harness itself behaves like the browser where the app depends on it.
import { describe, it, expect, vi } from 'vitest'
import { bootApp } from './helpers/bootApp'
import { createFakeChrome } from './helpers/fakeChrome'
import { makeNote } from './helpers/fixtures'

describe('harness: window.<id> access', () => {
  it('an appended element is reachable as window.<id> synchronously', async () => {
    await bootApp()
    const el = document.createElement('div')
    el.id = 'harness_probe_append'

    document.body.appendChild(el)

    expect(window.harness_probe_append).toBe(el)
  })

  it('an id set on an element already in the page is reachable', async () => {
    await bootApp()
    const el = document.createElement('div')
    document.body.appendChild(el)

    el.setAttribute('id', 'harness_probe_setattr')

    expect(window.harness_probe_setattr).toBe(el)
  })

  it('elements created through innerHTML are reachable synchronously', async () => {
    await bootApp()

    window.note_box.innerHTML = '<div id="harness_probe_html"></div>'

    expect(window.harness_probe_html).toBe(document.getElementById('harness_probe_html'))
  })

  it('ids exposed in one boot are gone in the next', async () => {
    await bootApp()
    const el = document.createElement('div')
    el.id = 'harness_probe_leak'
    document.body.appendChild(el)

    await bootApp()

    expect('harness_probe_leak' in window).toBe(false)
  })
})

describe('harness: isolation between boots', () => {
  it('document listeners from a previous boot are removed', async () => {
    await bootApp()
    const spy = vi.fn()
    document.addEventListener('harness-probe', spy)
    document.documentElement.addEventListener('harness-probe', spy)

    await bootApp()
    document.documentElement.dispatchEvent(new window.Event('harness-probe', { bubbles: true }))

    expect(spy).not.toHaveBeenCalled()
  })

  it('window listeners from a previous boot are removed', async () => {
    await bootApp()
    const spy = vi.fn()
    window.addEventListener('harness-probe', spy)

    await bootApp()
    window.dispatchEvent(new window.Event('harness-probe'))

    expect(spy).not.toHaveBeenCalled()
  })

  it('makeNote after bootApp does not reuse fixture ids', async () => {
    const a = makeNote()
    await bootApp({ chromeLocal: { notes: [a] } })

    const b = makeNote()

    expect(b.id).not.toBe(a.id)
  })
})

describe('harness: fake chrome', () => {
  it('chrome.storage.local serializes like JSON', async () => {
    const chrome = createFakeChrome()

    await chrome.storage.local.set({ value: { date: new Date(0), missing: undefined, list: [1, undefined] } })
    const { value } = await chrome.storage.local.get('value')

    expect(value).toEqual({ date: '1970-01-01T00:00:00.000Z', list: [1, null] })
    expect('missing' in value).toBe(false)
  })

  it('fake indexedDB stores Blobs by reference', async () => {
    const { createFakeIndexedDB } = await import('./helpers/fakeIndexedDB')
    const idb = createFakeIndexedDB()
    const blob = new Blob(['x'])
    const request = idb.open('x', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('s')

    const db = await new Promise((resolve) => {
      request.onsuccess = () => resolve(request.result)
    })
    const tx = db.transaction('s', 'readwrite')
    tx.objectStore('s').put(blob, 1)
    const completed = new Promise((resolve) => {
      tx.oncomplete = resolve
    })
    await completed

    const get = db.transaction('s', 'readonly').objectStore('s').get(1)
    const result = await new Promise((resolve) => {
      get.onsuccess = () => resolve(get.result)
    })

    expect(result).toBe(blob)
    expect(idb.stores.x.s.get(1)).toBe(blob)
  })

  it('fake chrome remove notifies onChanged', async () => {
    const chrome = createFakeChrome()
    const listener = vi.fn()
    chrome.storage.onChanged.addListener(listener)

    await chrome.storage.local.set({ a: 1 })
    await chrome.storage.local.remove('a')
    await Promise.resolve()

    expect('a' in chrome.storage.local.data).toBe(false)
    expect(listener).toHaveBeenLastCalledWith({ a: { oldValue: 1 } }, 'local')
    expect(chrome.storage.local.writes).toEqual([
      { op: 'set', keys: ['a'] },
      { op: 'remove', keys: ['a'] },
    ])
  })

  it('bootApp seeds media and stubs createObjectURL', async () => {
    const blob = new Blob(['img'])
    const app = await bootApp({ media: { 3: { image: blob, video: null } } })

    expect(app.idb.get(3).image).toBe(blob)
    expect(URL.createObjectURL(blob)).toBe('blob:sein/1')
    expect(app.objectUrls.get('blob:sein/1')).toBe(blob)
  })

  it('topSites and bookmarks also answer with promises', async () => {
    const chrome = createFakeChrome({ topSites: [{ url: 'https://a.test/', title: 'A' }] })

    await expect(chrome.topSites.get()).resolves.toEqual([{ url: 'https://a.test/', title: 'A' }])
    await expect(chrome.bookmarks.getTree()).resolves.toHaveLength(1)
  })
})
