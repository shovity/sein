import { describe, it, expect, vi } from 'vitest'
import { bootApp } from './helpers/bootApp'
import { makeNote, NOW, DAY, SYNC_URL } from './helpers/fixtures'

// A 1x1 transparent PNG.
const PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='
const PNG_DATA_URL = `data:image/png;base64,${PNG_BASE64}`
const OTHER_DATA_URL = `data:image/gif;base64,R0lGODlhAQABAAAAACw=`
const CORRUPT_DATA_URL = 'data:image/png;base64,@@not-base64@@'

const bytesOf = (base64) => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))

const sha256 = async (blob) => {
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

const boot = (notes, extra = {}) =>
  bootApp({
    chromeLocal: Object.fromEntries(notes.map((note) => [`note_${note.id}`, note])),
    localStorage: { last_clear_trash: NOW },
    ...extra,
  })

const stored = (app, id) => app.storedNotes().find((n) => n.id === id)
const editorOf = (app, id) => app.noteEl(id).querySelector('.note-editor')

const pasteFiles = (app, id, files) => {
  const editor = editorOf(app, id)
  const range = document.createRange()
  range.selectNodeContents(editor)
  range.collapse(false)
  window.getSelection().removeAllRanges()
  window.getSelection().addRange(range)

  const event = new window.Event('paste', { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'clipboardData', { value: { files, getData: () => '', types: ['Files'] } })
  editor.dispatchEvent(event)
  return event
}

// A paste whose clipboard has `files` and `data` (type -> string), like the browser's.
const pasteClipboard = (app, id, { files = [], data = {} }) => {
  const editor = editorOf(app, id)
  const event = new window.Event('paste', { bubbles: true, cancelable: true })
  const clipboardData = { files, getData: (type) => data[type] ?? '', types: [...Object.keys(data), 'Files'] }
  Object.defineProperty(event, 'clipboardData', { value: clipboardData })
  editor.dispatchEvent(event)
  return event
}

const pngFile = () => new window.File([bytesOf(PNG_BASE64)], 'a.png', { type: 'image/png' })

// IndexedDB is blocked by another connection: every open fails.
const blockedDatabase = () =>
  vi.spyOn(indexedDB, 'open').mockImplementation(() => {
    const request = {}
    queueMicrotask(() => request.onblocked?.({ target: request }))
    return request
  })

describe('images in notes', () => {
  it('a pasted image file that cannot be stored goes in inline, and is never lost', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const note = makeNote({ msg: 'text' })
    const app = await boot([note], { beforeImport: blockedDatabase })

    const event = pasteFiles(app, note.id, [pngFile()])
    expect(event.defaultPrevented).toBe(true)
    await app.waitFor(() => stored(app, note.id).msg.includes('<img'))

    expect(stored(app, note.id).msg).toBe(`text<img src="${PNG_DATA_URL}">`)
    expect(editorOf(app, note.id).querySelector('img').getAttribute('src')).toBe(PNG_DATA_URL)
  })

  it('pasting an image file stores it and references it', async () => {
    const note = makeNote({ msg: 'text' })
    const app = await boot([note])
    const file = new window.File([bytesOf(PNG_BASE64)], 'a.png', { type: 'image/png' })
    const hash = await sha256(file)

    const event = pasteFiles(app, note.id, [file])
    expect(event.defaultPrevented).toBe(true)

    await app.waitFor(() => stored(app, note.id).msg.includes('data-img'))

    expect(app.images.get(hash).blob).toBe(file)
    expect(app.images.get(hash).at).toBe(Date.now())
    expect(stored(app, note.id).msg).toContain(`data-img="${hash}"`)
    expect(stored(app, note.id).msg).not.toContain('src=')

    const img = editorOf(app, note.id).querySelector('img')
    expect(img.getAttribute('src')).toMatch(/^blob:sein\//)
    expect(app.objectUrls.get(img.getAttribute('src'))).toBe(file)
  })

  it('pasting an image already stored keeps its blob and refreshes its time', async () => {
    const note = makeNote({ msg: 'text' })
    const file = new window.File([bytesOf(PNG_BASE64)], 'a.png', { type: 'image/png' })
    const first = new window.File([bytesOf(PNG_BASE64)], 'first.png', { type: 'image/png' })
    const hash = await sha256(file)
    const app = await boot([note], { images: { [hash]: { blob: first, at: 7 } } })

    pasteFiles(app, note.id, [file])
    await app.waitFor(() => stored(app, note.id).msg.includes('data-img'))

    expect(app.images.get(hash).blob).toBe(first)
    expect(app.images.get(hash).at).toBe(Date.now())
  })

  it('pasting an image stored within half a day keeps its time', async () => {
    const note = makeNote({ msg: 'text' })
    const file = new window.File([bytesOf(PNG_BASE64)], 'a.png', { type: 'image/png' })
    const hash = await sha256(file)
    const at = NOW - DAY / 4
    const app = await boot([note], { images: { [hash]: { blob: file, at } } })

    pasteFiles(app, note.id, [file])
    await app.waitFor(() => stored(app, note.id).msg.includes('data-img'))

    expect(app.images.get(hash).at).toBe(at)
  })

  it('pasted html with a data: image is converted', async () => {
    const note = makeNote({ msg: 'text' })
    const app = await boot([note])

    await app.pasteInNote(note.id, `text<img src="${PNG_DATA_URL}">`)
    await app.waitFor(() => stored(app, note.id).msg.includes('data-img'))

    const { msg } = stored(app, note.id)
    expect(msg).not.toContain('data:')
    expect(msg).not.toContain('src=')
    expect(app.images.size).toBe(1)
    expect(msg).toContain(`data-img="${[...app.images.keys()][0]}"`)
    expect(editorOf(app, note.id).querySelector('img').getAttribute('src')).toMatch(/^blob:sein\//)
  })

  it('note is written only after its image is stored', async () => {
    const note = makeNote({ msg: 'text' })
    const app = await boot([note])
    const file = new window.File([bytesOf(PNG_BASE64)], 'a.png', { type: 'image/png' })
    const hash = await sha256(file)
    const { local } = app.chrome.storage
    const original = local.set
    const seen = []

    vi.spyOn(local, 'set').mockImplementation((items, cb) => {
      if (items[`note_${note.id}`]) {
        seen.push({ msg: items[`note_${note.id}`].msg, stored: app.images?.has(hash) ?? false })
      }
      return original(items, cb)
    })

    pasteFiles(app, note.id, [file])
    await app.waitFor(() => stored(app, note.id).msg.includes('data-img'))

    expect(seen.length).toBeGreaterThan(0)
    expect(seen.every((write) => write.stored)).toBe(true)
  })

  it('notes render with their images on boot', async () => {
    const blob = new Blob(['img-bytes'], { type: 'image/png' })
    const note = makeNote({ msg: 'see <img data-img="h1">' })
    const app = await boot([note], { images: { h1: { blob, at: 1 } } })

    const img = editorOf(app, note.id).querySelector('img')
    expect(app.objectUrls.get(img.getAttribute('src'))).toBe(blob)
    // The stored note is not rewritten on boot.
    expect(stored(app, note.id).msg).toBe('see <img data-img="h1">')
  })

  it('switching workspace renders the notes there with their images', async () => {
    const blob = new Blob(['img-bytes'], { type: 'image/png' })
    const here = makeNote({ msg: 'here' })
    const there = makeNote({ msg: '<img data-img="h2">', workspace: 1 })
    const app = await boot([here, there], { images: { h2: { blob, at: 1 } } })

    await app.click('#btn_switch_workspace')

    expect(app.renderedNoteIds()).toEqual([there.id])
    const img = editorOf(app, there.id).querySelector('img')
    expect(app.objectUrls.get(img.getAttribute('src'))).toBe(blob)
  })

  it('boot migrates inline images out of notes', async () => {
    const note = makeNote({ msg: `a<img src="${PNG_DATA_URL}">b<img src="${OTHER_DATA_URL}">` })
    const sizesAtSet = []
    const app = await boot([note], {
      beforeImport: (chrome) => {
        const original = chrome.storage.local.set

        vi.spyOn(chrome.storage.local, 'set').mockImplementation((items, cb) => {
          if (items[`note_${note.id}`]) {
            sizesAtSet.push(indexedDB.stores?.sein?.images?.size ?? 0)
          }
          return original(items, cb)
        })
      },
    })

    await app.waitFor(() => !stored(app, note.id).msg.includes('data:'))

    expect(app.images.size).toBe(2)
    const { msg, updatedAt } = stored(app, note.id)
    expect(msg).not.toContain('data:')
    expect(msg).not.toContain('blob:')
    expect(msg).toMatch(/^a<img data-img="[0-9a-f]{64}">b<img data-img="[0-9a-f]{64}">$/)
    // The same note in its stored form, not an edit: sync must not take it for one.
    expect(updatedAt).toBe(note.updatedAt)
    expect(sizesAtSet).toEqual([2])

    // The board shows the images, now from the store.
    const srcs = [...editorOf(app, note.id).querySelectorAll('img')].map((img) => img.getAttribute('src'))
    expect(srcs.every((src) => src.startsWith('blob:sein/'))).toBe(true)
  })

  it('migrated notes are rendered before the migration and stay when it fails', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const note = makeNote({ msg: `a<img src="${PNG_DATA_URL}">` })
    const app = await boot([note], {
      beforeImport: () => {
        vi.spyOn(window.crypto.subtle, 'digest').mockRejectedValue(new Error('no digest'))
      },
    })

    await app.waitFor(() => errors.mock.calls.length > 0)

    expect(app.renderedNoteIds()).toEqual([note.id])
    expect(editorOf(app, note.id).querySelector('img').getAttribute('src')).toBe(PNG_DATA_URL)
    expect(stored(app, note.id).msg).toBe(note.msg)
  })

  it('one undecodable inline image does not stop the others', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const note = makeNote({ msg: `<img src="${CORRUPT_DATA_URL}"><img src="${PNG_DATA_URL}">` })
    const app = await boot([note])

    await app.waitFor(() => stored(app, note.id).msg.includes('data-img'))

    const { msg } = stored(app, note.id)
    expect(app.images.size).toBe(1)
    expect(msg).toContain(`<img src="${CORRUPT_DATA_URL}">`)
    expect(msg).toContain(`data-img="${[...app.images.keys()][0]}"`)
    expect(msg).not.toContain(PNG_DATA_URL)
    expect(errors).toHaveBeenCalled()
  })

  it('a migrated note is not an edit: push does not send it, and a newer server copy wins at pull', async () => {
    const note = makeNote({ msg: `a<img src="${PNG_DATA_URL}">`, updatedAt: NOW - DAY })
    const server = { ...note, msg: 'edited on another device', updatedAt: NOW - 60e3 }
    const app = await boot([note], {
      localStorage: {
        last_clear_trash: NOW,
        config: { log_level: 'error', number_of_workspace: 2, sync_url: SYNC_URL },
        push_date: NOW - 3600e3,
        pull_date: NOW - 3600e3,
      },
      fetch: { GET: { data: [{ raw: server }] } },
    })

    await app.waitFor(() => stored(app, note.id).msg === server.msg)

    expect(stored(app, note.id)).toEqual(server)
    expect(app.fetch.requests.filter((r) => r.method === 'POST')).toEqual([])
    expect(editorOf(app, note.id).innerHTML).toBe(server.msg)
  })

  it('a loaded note still holding an inline image is migrated in the background of a boot with an index', async () => {
    const note = makeNote({ msg: `a<img src="${PNG_DATA_URL}">` })
    const app = await boot([note], {
      localStorage: { last_clear_trash: NOW, [`i:${note.id}`]: { w: 0, u: note.updatedAt } },
    })

    await app.waitFor(() => stored(app, note.id).msg.includes('data-img'))

    const { msg, updatedAt } = stored(app, note.id)
    expect(app.images.size).toBe(1)
    expect(msg).toBe(`a<img data-img="${[...app.images.keys()][0]}">`)
    expect(updatedAt).toBe(note.updatedAt)
    expect(app.ls(`i:${note.id}`)).toEqual({ w: 0, u: note.updatedAt, img: [...app.images.keys()] })
    expect(editorOf(app, note.id).querySelector('img').getAttribute('src')).toMatch(/^blob:sein\//)
  })

  it('migration is idempotent', async () => {
    const note = makeNote({ msg: `a<img src="${PNG_DATA_URL}">` })
    let app = await boot([note])
    await app.waitFor(() => stored(app, note.id).msg.includes('data-img'))

    const migrated = stored(app, note.id)
    const images = new Map(app.images)

    app = await bootApp({
      chromeLocal: { [`note_${note.id}`]: migrated },
      localStorage: { last_clear_trash: NOW },
      images: Object.fromEntries(images),
    })

    expect(app.chrome.storage.local.writes.filter((w) => w.keys.includes(`note_${note.id}`))).toEqual([])
    expect(stored(app, note.id)).toEqual(migrated)
  })

  it('missing image renders without src and warns once', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const a = makeNote({ msg: '<img data-img="missing">' })
    const b = makeNote({ msg: 'x<img data-img="missing">' })
    // logger.warning is shown from the `warning` log level.
    const app = await boot([a, b], { localStorage: { last_clear_trash: NOW, config: { log_level: 'warning' } } })

    for (const id of [a.id, b.id]) {
      expect(editorOf(app, id).querySelector('img').hasAttribute('src')).toBe(false)
    }

    expect(warn.mock.calls.filter((args) => args.join(' ').includes('missing'))).toHaveLength(1)
  })

  it('typing in a note with images keeps the reference format', async () => {
    const note = makeNote({ msg: 'text' })
    const app = await boot([note])
    const file = new window.File([bytesOf(PNG_BASE64)], 'a.png', { type: 'image/png' })

    pasteFiles(app, note.id, [file])
    await app.waitFor(() => stored(app, note.id).msg.includes('data-img'))

    const editor = editorOf(app, note.id)
    editor.appendChild(document.createTextNode(' more'))
    editor.dispatchEvent(new window.KeyboardEvent('keyup', { key: 'e', bubbles: true }))
    await app.flush()

    const { msg } = stored(app, note.id)
    expect(msg).toContain(' more')
    expect(msg).toContain('data-img=')
    expect(msg).not.toContain('blob:')
    expect(msg).not.toContain('src=')
  })

  it('an existing version 1 database keeps its media when the images store is added', async () => {
    const wallpaper = new Blob(['m'])
    const note = makeNote({ msg: 'text' })
    const app = await boot([note], { media: { 1: { image: wallpaper, video: null } } })
    const file = new window.File([bytesOf(PNG_BASE64)], 'a.png', { type: 'image/png' })

    pasteFiles(app, note.id, [file])
    await app.waitFor(() => stored(app, note.id).msg.includes('data-img'))

    expect(app.images.size).toBe(1)
    expect(app.idb.get(1).image).toBe(wallpaper)
  })

  it('a paste with text next to the image files pastes the text', async () => {
    const note = makeNote({ msg: 'text' })
    const app = await boot([note])

    const event = pasteClipboard(app, note.id, {
      files: [pngFile()],
      data: { 'text/plain': 'cell A1', 'text/html': '<table><tr><td>cell A1</td></tr></table>' },
    })
    expect(event.defaultPrevented).toBe(false)

    // The browser's default action inserts the pasted html (jsdom has none).
    editorOf(app, note.id).innerHTML = 'text<table><tbody><tr><td>cell A1</td></tr></tbody></table>'
    await app.flush()

    expect(stored(app, note.id).msg).toContain('cell A1')
    expect(stored(app, note.id).msg).not.toContain('data-img')
    expect(app.images?.size ?? 0).toBe(0)
  })

  it('a screenshot paste (files, html only a lone img) stores the file', async () => {
    const note = makeNote({ msg: 'text' })
    const app = await boot([note])
    const file = pngFile()
    const hash = await sha256(file)

    const event = pasteClipboard(app, note.id, {
      files: [file],
      data: { 'text/html': '<meta charset="utf-8"><img src="https://x.test/a.png">' },
    })
    expect(event.defaultPrevented).toBe(true)

    await app.waitFor(() => stored(app, note.id).msg.includes('data-img'))
    expect(app.images.get(hash).blob).toBe(file)
  })

  it('pasted html images are dropped when the note was removed meanwhile', async () => {
    const note = makeNote({ msg: '' })
    const hash = await sha256(new Blob([bytesOf(PNG_BASE64)]))
    const app = await boot([note])
    const editor = editorOf(app, note.id)

    editor.innerHTML = `<img src="${PNG_DATA_URL}">`
    editor.dispatchEvent(new window.Event('paste', { bubbles: true }))
    // The note is still empty in memory, so remove deletes it.
    const remove = document.querySelector(`[click-emit="note_remove:${note.id}"]`)
    remove.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))

    await app.waitFor(() => app.images?.has(hash) && !app.noteEl(note.id), 200)
    for (let i = 0; i < 5; i++) {
      await new Promise((resolve) => setImmediate(resolve))
      await app.flush()
    }

    expect(stored(app, note.id)).toBeUndefined()
  })

  it('pasted html images are not saved from an editor no longer on the page', async () => {
    const note = makeNote({ msg: 'text' })
    const app = await boot([note])
    const editor = editorOf(app, note.id)

    editor.innerHTML = `text<img src="${PNG_DATA_URL}">`
    editor.dispatchEvent(new window.Event('paste', { bubbles: true }))
    app.noteEl(note.id).remove()
    for (let i = 0; i < 10; i++) {
      await new Promise((resolve) => setImmediate(resolve))
      await app.flush()
    }

    expect(stored(app, note.id).msg).toBe('text')
  })

  it('an image missing from the store keeps its inline src through an edit', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const msg = `a<img data-img="${'f'.repeat(64)}" src="${PNG_DATA_URL}">`
    const note = makeNote({ msg })
    // The migration cannot store the image.
    const app = await boot([note], {
      beforeImport: () => vi.spyOn(window.crypto.subtle, 'digest').mockRejectedValue(new Error('no digest')),
    })
    await app.flush()

    expect(editorOf(app, note.id).querySelector('img').getAttribute('src')).toBe(PNG_DATA_URL)

    await app.typeInNote(note.id, `${editorOf(app, note.id).innerHTML} more`)

    expect(stored(app, note.id).msg).toContain(`src="${PNG_DATA_URL}"`)
    expect(stored(app, note.id).msg).toContain(' more')
  })
})

describe('images and IndexedDB trouble at boot', () => {
  it('a blocked database open does not stop the notes rendering', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const note = makeNote({ msg: '<img data-img="h1">' })
    const app = await boot([note], {
      beforeImport: () => {
        vi.spyOn(indexedDB, 'open').mockImplementation(() => {
          const request = {}
          queueMicrotask(() => request.onblocked?.({ target: request }))
          return request
        })
      },
    })
    await app.advance(300)

    expect(app.renderedNoteIds()).toEqual([note.id])
  })

  it('a database that never opens delays the render a moment only, and images attach once read', async () => {
    const blob = new window.Blob(['img-bytes'], { type: 'image/png' })
    const note = makeNote({ msg: 'see <img data-img="h1">' })
    let release = null
    const app = await boot([note], {
      images: { h1: { blob, at: 1 } },
      beforeImport: () => {
        const original = indexedDB.open.bind(indexedDB)

        vi.spyOn(indexedDB, 'open').mockImplementation((...args) => {
          const proxy = {}

          release = () => {
            const real = original(...args)

            for (const name of ['onupgradeneeded', 'onsuccess', 'onerror']) {
              real[name] = (e) => {
                proxy.result = real.result
                proxy.error = real.error
                proxy[name]?.(e)
              }
            }
          }

          return proxy
        })
      },
    })

    await app.advance(300)
    expect(app.renderedNoteIds()).toEqual([note.id])
    expect(editorOf(app, note.id).querySelector('img').hasAttribute('src')).toBe(false)

    release()
    await app.flush()

    const img = editorOf(app, note.id).querySelector('img')
    expect(app.objectUrls.get(img.getAttribute('src'))).toBe(blob)
  })
})

const SYNC_CONFIG = { log_level: 'error', number_of_workspace: 2, sync_url: SYNC_URL }
const posts = (app) => app.fetch.requests.filter((r) => r.method === 'POST')

describe('images through sync', () => {
  it('push sends images inline', async () => {
    const blob = new window.Blob([bytesOf(PNG_BASE64)], { type: 'image/png' })
    const note = makeNote({ msg: 'see <img data-img="h1">', updatedAt: NOW - 600e3 })
    const app = await boot([note], {
      images: { h1: { blob, at: 1 } },
      localStorage: { config: SYNC_CONFIG, last_clear_trash: NOW, push_date: NOW - 3600e3, pull_date: NOW },
    })
    await app.waitFor(() => posts(app).length > 0)

    const [sent] = posts(app)[0].body.notes
    expect(sent.msg).toContain('data-img="h1"')
    expect(sent.msg).toContain('src="data:image/png;base64,')
    expect(stored(app, note.id)).toEqual(note)
  })

  it('a note whose images cannot be read is kept for the next push, and the others are sent', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const plain = makeNote({ msg: 'plain', updatedAt: NOW - 600e3 })
    const withImage = makeNote({ msg: 'see <img data-img="h1">', updatedAt: NOW - 300e3 })
    const app = await boot([plain, withImage], {
      localStorage: { config: SYNC_CONFIG, last_clear_trash: NOW, push_date: NOW - 3600e3, pull_date: NOW },
      beforeImport: blockedDatabase,
    })
    await app.waitFor(() => posts(app).length > 0)

    expect(posts(app)[0].body.notes.map((note) => note.id)).toEqual([plain.id])
    expect(app.ls('push_date')).toBeLessThan(withImage.updatedAt)
    expect(app.ls('push_date')).toBeGreaterThanOrEqual(NOW - 3600e3)
  })

  it('pull extracts inline images', async () => {
    const remote = makeNote({ msg: `x<img src="${PNG_DATA_URL}">`, updatedAt: NOW - 60e3 })
    const hash = await sha256(new Blob([bytesOf(PNG_BASE64)]))
    const app = await boot([], {
      localStorage: { config: SYNC_CONFIG, last_clear_trash: NOW, push_date: NOW, pull_date: NOW - 3600e3 },
      fetch: { GET: { data: [{ raw: remote }] } },
    })
    await app.waitFor(() => stored(app, remote.id)?.msg.includes('data-img'))

    const { msg, updatedAt } = stored(app, remote.id)
    expect(msg).toBe(`x<img data-img="${hash}">`)
    expect(updatedAt).toBe(remote.updatedAt)
    expect(app.images.has(hash)).toBe(true)
    const img = editorOf(app, remote.id).querySelector('img')
    expect(app.objectUrls.get(img.getAttribute('src'))).toBe(app.images.get(hash).blob)
  })

  it('pull of a pushed note (reference and inline src) stores the reference', async () => {
    const hash = await sha256(new Blob([bytesOf(PNG_BASE64)]))
    const remote = makeNote({ msg: `<img data-img="${hash}" src="${PNG_DATA_URL}">`, updatedAt: NOW - 60e3 })
    const app = await boot([], {
      localStorage: { config: SYNC_CONFIG, last_clear_trash: NOW, push_date: NOW, pull_date: NOW - 3600e3 },
      fetch: { GET: { data: [{ raw: remote }] } },
    })
    await app.waitFor(() => stored(app, remote.id) && !stored(app, remote.id).msg.includes('data:'))

    expect(stored(app, remote.id).msg).toBe(`<img data-img="${hash}">`)
    expect(app.images.has(hash)).toBe(true)
  })

  it('incoming note from another tab renders at once, and its image attaches once read', async () => {
    const blob = new window.Blob(['img-bytes'], { type: 'image/png' })
    const app = await boot([makeNote()], { images: { h9: { blob, at: 1 } } })
    await app.advance(500)

    const other = makeNote({ id: '9000', msg: '<img data-img="h9">', updatedAt: NOW })
    app.chrome.simulateExternalChange({ note_9000: { newValue: other } })

    // Rendered in the same task as the change: the board never shows the old memory.
    expect(app.renderedNoteIds()).toContain('9000')

    await app.advance(500)
    const img = editorOf(app, '9000').querySelector('img')
    expect(app.objectUrls.get(img.getAttribute('src'))).toBe(blob)
  })

  // IndexedDB never opens: every image read waits for good.
  const stuckDatabase = () => vi.spyOn(indexedDB, 'open').mockImplementation(() => ({}))

  it('a change from another tab is shown at once while its images are read, and typing edits it', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const note = makeNote({ msg: 'old' })
    const app = await boot([note], { beforeImport: stuckDatabase })
    await app.advance(500)

    const newer = { ...note, msg: 'new <img data-img="h9">', updatedAt: NOW }
    app.chrome.storage.local.data[`note_${note.id}`] = newer
    app.chrome.simulateExternalChange({ [`note_${note.id}`]: { newValue: newer } })
    await app.flush()

    expect(editorOf(app, note.id).innerHTML).toBe('new <img data-img="h9">')

    await app.typeInNote(note.id, `${editorOf(app, note.id).innerHTML} more`)
    expect(stored(app, note.id).msg).toBe('new <img data-img="h9"> more')
  })

  it('a pulled note is shown at once while its images are read', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const note = makeNote({ msg: 'old' })
    const pulled = { ...note, msg: 'pulled <img data-img="h9">', updatedAt: NOW - 1000 }
    const app = await boot([note], {
      localStorage: { config: SYNC_CONFIG, last_clear_trash: NOW, push_date: NOW, pull_date: NOW - 3600e3 },
      fetch: { GET: { data: [{ raw: pulled }] } },
      beforeImport: stuckDatabase,
    })

    expect(editorOf(app, note.id).innerHTML).toBe('pulled <img data-img="h9">')
    expect(stored(app, note.id)).toEqual(pulled)
  })

  it('typing in, grabbing, marking or removing a note no longer in memory does nothing', async () => {
    const note = makeNote()
    const app = await boot([note])
    // What a render left behind for a note that has since left memory.
    const stray = document.createElement('div')
    stray.id = 'noteid_4242'
    stray.innerHTML = `
      <div class="note-controls" note-move-id="4242">
        <div class="note-remove" click-emit="note_remove:4242">x</div>
      </div>
      <div class="note-rainbow"><div click-emit="note_mark:4242,primary"></div></div>
      <div class="note-editor" contenteditable="true" note-editor-id="4242">x</div>`
    document.querySelector('#note_box').appendChild(stray)

    await app.typeInNote('4242', 'typed')
    await app.mouse('mousedown', '[note-editor-id="4242"]')
    await app.mouse('mousedown', '[note-move-id="4242"]')
    await app.mouse('mouseup')
    await app.click('[click-emit="note_mark:4242,primary"]')
    await app.click('[click-emit="note_remove:4242"]')
    await app.advance(1000)

    expect(app.storedNotes().map((n) => n.id)).toEqual([note.id])
    expect(stored(app, note.id)).toEqual(note)
  })

  it('an inline image from another tab is shown and kept, not extracted in memory', async () => {
    const app = await boot([makeNote()])
    await app.advance(500)

    const other = makeNote({ id: '9000', msg: `a<img src="${PNG_DATA_URL}">`, updatedAt: NOW })
    app.chrome.simulateExternalChange({ note_9000: { newValue: other } })
    await app.advance(500)

    expect(editorOf(app, '9000').querySelector('img').getAttribute('src')).toBe(PNG_DATA_URL)
    expect(app.images?.size ?? 0).toBe(0)

    await app.typeInNote('9000', `${editorOf(app, '9000').innerHTML} b`)
    expect(stored(app, '9000').msg).toContain(`src="${PNG_DATA_URL}"`)
  })

  it('a removal from another tab arriving while a change waits for images stays removed', async () => {
    const app = await boot([makeNote()], {
      // IndexedDB never opens: each render waits its full time for images.
      beforeImport: () => vi.spyOn(indexedDB, 'open').mockImplementation(() => ({})),
    })
    await app.advance(500)

    const other = makeNote({ id: '9000', msg: '<img data-img="h9">', updatedAt: NOW })
    app.chrome.simulateExternalChange({ note_9000: { newValue: other } })
    await app.advance(250)
    app.chrome.simulateExternalChange({ note_9000: { oldValue: other } })
    await app.advance(1000)

    expect(app.renderedNoteIds()).not.toContain('9000')
    expect(stored(app, '9000')).toBeUndefined()
  })
})

describe('image gc', () => {
  const OLD = NOW - 2 * DAY
  const blob = () => new window.Blob(['x'], { type: 'image/png' })

  const bootGc = (notes, images, localStorage = {}) =>
    boot(notes, { images, localStorage: { last_clear_trash: NOW, ...localStorage } })

  it('gc removes old unreferenced images', async () => {
    const app = await bootGc([makeNote()], { old: { blob: blob(), at: OLD } })
    await app.advance(10000)

    expect(app.images.has('old')).toBe(false)
    expect(app.ls('last_gc_images')).toBeGreaterThanOrEqual(NOW)
  })

  it('gc keeps unreferenced images younger than a day', async () => {
    const app = await bootGc([makeNote()], { young: { blob: blob(), at: NOW - DAY + 60e3 } })
    await app.advance(10000)

    expect(app.images.has('young')).toBe(true)
  })

  it('gc keeps referenced images', async () => {
    const notes = [
      makeNote({ msg: '<img data-img="here">' }),
      makeNote({ msg: '<img data-img="there">', workspace: 1 }),
      makeNote({ msg: '<img data-img="trash">', workspace: -1, removeAt: NOW - DAY }),
    ]
    const app = await bootGc(notes, {
      here: { blob: blob(), at: OLD },
      there: { blob: blob(), at: OLD },
      trash: { blob: blob(), at: OLD },
      old: { blob: blob(), at: OLD },
    })
    await app.advance(10000)

    expect([...app.images.keys()].sort()).toEqual(['here', 'there', 'trash'])
  })

  it('an old image stored again survives gc', async () => {
    const note = makeNote({ msg: 'text' })
    const file = new window.File([bytesOf(PNG_BASE64)], 'a.png', { type: 'image/png' })
    const hash = await sha256(file)
    const app = await bootGc([note], { [hash]: { blob: file, at: OLD } })

    // Pasted again, then taken out of the note before gc: gc sees no reference, but the image is fresh.
    pasteFiles(app, note.id, [file])
    await app.waitFor(() => stored(app, note.id).msg.includes('data-img'))
    await app.typeInNote(note.id, 'text again')
    await app.advance(10000)

    expect(app.images.has(hash)).toBe(true)
  })

  it('an image stored again while gc runs survives', async () => {
    const app = await bootGc([makeNote()], { old: { blob: blob(), at: OLD } })
    const map = app.images
    const values = map.values.bind(map)

    // Another tab pastes the image again right after gc listed the stored images: its `at` is refreshed.
    map.values = () => {
      const listed = values()
      queueMicrotask(() => map.set('old', { ...map.get('old'), at: Date.now() }))
      return listed
    }
    await app.advance(10000)

    expect(app.images.has('old')).toBe(true)
  })

  it('gc runs at most once per cooldown', async () => {
    const app = await bootGc([makeNote()], { old: { blob: blob(), at: OLD } }, { last_gc_images: NOW - 1000 })
    await app.advance(10000)

    expect(app.images.has('old')).toBe(true)
  })
})
