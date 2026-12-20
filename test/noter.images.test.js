import { describe, it, expect, vi } from 'vitest'
import { bootApp } from './helpers/bootApp'
import { makeNote, NOW } from './helpers/fixtures'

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

describe('images in notes', () => {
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

  it('pasting an image already stored keeps its first time', async () => {
    const note = makeNote({ msg: 'text' })
    const file = new window.File([bytesOf(PNG_BASE64)], 'a.png', { type: 'image/png' })
    const hash = await sha256(file)
    const app = await boot([note], { images: { [hash]: { blob: file, at: 7 } } })

    pasteFiles(app, note.id, [file])
    await app.waitFor(() => stored(app, note.id).msg.includes('data-img'))

    expect(app.images.get(hash).at).toBe(7)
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
    expect(updatedAt).toBeGreaterThan(note.updatedAt)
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
})
