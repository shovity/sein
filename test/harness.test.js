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

  it('topSites and bookmarks also answer with promises', async () => {
    const chrome = createFakeChrome({ topSites: [{ url: 'https://a.test/', title: 'A' }] })

    await expect(chrome.topSites.get()).resolves.toEqual([{ url: 'https://a.test/', title: 'A' }])
    await expect(chrome.bookmarks.getTree()).resolves.toHaveLength(1)
  })
})
