import { describe, it, expect, vi } from 'vitest'
import { bootApp } from './helpers/bootApp'
import { makeNote, NOW, DAY } from './helpers/fixtures'

const boot = (notes, extra = {}) =>
  bootApp({
    chromeLocal: { notes, version: NOW - DAY },
    localStorage: { last_clear_trash: NOW },
    ...extra,
  })

const stored = (app, id) => app.storedNotes().find((n) => n.id === id)
const editorOf = (app, id) => app.noteEl(id).querySelector('.note-editor')

describe('note storage', () => {
  it('boot migrates the legacy notes array', async () => {
    const a = makeNote()
    const b = makeNote()
    const app = await boot([a, b])
    const { data, writes } = app.chrome.storage.local

    expect(data.notes).toBeUndefined()
    expect(data.version).toBeUndefined()
    expect(app.storedNotes()).toEqual([a, b])

    const setAt = writes.findIndex((w) => w.op === 'set' && w.keys.includes(`note_${a.id}`))
    const removeAt = writes.findIndex((w) => w.op === 'remove' && w.keys.includes('notes'))
    expect(setAt).toBeGreaterThanOrEqual(0)
    expect(removeAt).toBeGreaterThan(setAt)
    expect(writes[removeAt]).toEqual({ op: 'remove', keys: ['notes', 'version', 'notes_migrated'] })
    expect(data.notes_migrated).toBeUndefined()
  })

  it('notes are rendered and the legacy keys kept when the migration write fails', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const a = makeNote()
    const app = await boot([a], {
      beforeImport: (chrome) => vi.spyOn(chrome.storage.local, 'set').mockRejectedValue(new Error('quota')),
    })

    expect(app.renderedNoteIds()).toEqual([a.id])
    expect(app.chrome.storage.local.data.notes).toEqual([a])
    expect(errors).toHaveBeenCalled()
  })

  it('a failed note write is logged and written again by the next save', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const note = makeNote()
    const app = await boot([note])
    const { local } = app.chrome.storage
    const set = vi.spyOn(local, 'set').mockRejectedValueOnce(new Error('quota'))

    await app.typeInNote(note.id, 'first')
    expect(errors).toHaveBeenCalled()
    expect(set).toHaveBeenCalledTimes(1)
    expect(stored(app, note.id).msg).not.toBe('first')

    // Nothing changed in the note itself: only the rolled back entry makes the next flush write it.
    await app.typeInNote(note.id, 'second')
    expect(set).toHaveBeenCalledTimes(2)
    expect(stored(app, note.id).msg).toBe('second')
  })

  it('migration keeps the newer of array and key', async () => {
    const a = makeNote({ msg: 'old' })
    const newer = { ...a, msg: 'new', updatedAt: a.updatedAt + 1000 }
    const app = await bootApp({
      chromeLocal: { notes: [a], version: NOW - DAY, [`note_${a.id}`]: newer },
      localStorage: { last_clear_trash: NOW },
    })

    expect(app.storedNotes()).toEqual([newer])
    expect(app.noteEl(a.id).querySelector('.note-editor').innerHTML).toBe('new')
  })

  it('a store already on note keys is not rewritten at boot', async () => {
    const a = makeNote()
    const app = await bootApp({ chromeLocal: { [`note_${a.id}`]: a }, localStorage: { last_clear_trash: NOW } })

    const { writes } = app.chrome.storage.local
    expect(writes.filter((w) => w.keys.some((key) => key.startsWith('note')))).toEqual([])
    expect(app.renderedNoteIds()).toEqual([a.id])
  })

  it('typing writes only the edited note', async () => {
    const notes = [makeNote(), makeNote(), makeNote()]
    const app = await boot(notes)

    await app.typeInNote(notes[1].id, 'edited')

    expect(app.chrome.storage.local.writes.at(-1)).toEqual({ op: 'set', keys: [`note_${notes[1].id}`] })
  })

  it('typing is written without advancing timers', async () => {
    const note = makeNote()
    const app = await boot([note])

    await app.typeInNote(note.id, 'instant')

    expect(stored(app, note.id).msg).toBe('instant')
  })

  it('deleting an empty note removes its key', async () => {
    const empty = makeNote({ msg: '' })
    const app = await boot([empty, makeNote()])

    await app.click(`[click-emit="note_remove:${empty.id}"]`)

    expect(app.chrome.storage.local.writes.at(-1)).toEqual({ op: 'remove', keys: [`note_${empty.id}`] })
    expect(app.chrome.storage.local.data[`note_${empty.id}`]).toBeUndefined()
  })

  it('mark bumps updatedAt', async () => {
    const note = makeNote()
    const app = await boot([note])
    await app.advance(1000)

    await app.click(`[click-emit="note_mark:${note.id},danger"]`)

    expect(stored(app, note.id)).toMatchObject({ status: 'danger', updatedAt: Date.now() })
  })
})

describe('note lifecycle', () => {
  it('renders note status and #mono class', async () => {
    const note = makeNote({ status: 'danger', msg: '#mono code' })
    const plain = makeNote()
    const app = await boot([note, plain])

    expect(app.noteEl(note.id).getAttribute('note-status')).toBe('danger')
    expect(app.noteEl(note.id).classList.contains('note-ffm')).toBe(true)
    expect(app.noteEl(plain.id).classList.contains('note-ffm')).toBe(false)
    expect(editorOf(app, note.id).innerHTML).toBe('#mono code')
  })

  it('New note in the click menu creates a default note at the click point', async () => {
    const app = await boot([])
    vi.spyOn(Math, 'random').mockReturnValue(0.5)
    await app.advance(1000)
    const clickedAt = Date.now()

    await app.menu('#menu_note_add', 400, 250)

    const notes = app.storedNotes()
    expect(notes).toHaveLength(1)
    expect(notes[0]).toMatchObject({
      id: String(clickedAt),
      msg: '',
      w: 300,
      h: 100,
      workspace: 0,
      status: 'default',
      x: 400,
      y: 250,
    })
    expect(typeof notes[0].updatedAt).toBe('number')
    expect(app.chrome.storage.local.writes.at(-1)).toEqual({ op: 'set', keys: [`note_${clickedAt}`] })
    expect(app.renderedNoteIds()).toEqual([String(clickedAt)])
  })

  it('typing saves msg and bumps updatedAt', async () => {
    const note = makeNote()
    const app = await boot([note])
    await app.advance(1000)

    await app.typeInNote(note.id, 'hello <b>world</b>')

    expect(stored(app, note.id).msg).toBe('hello <b>world</b>')
    expect(stored(app, note.id).updatedAt).toBe(Date.now())
  })

  it('typing without change does not save', async () => {
    const note = makeNote({ msg: 'same' })
    const app = await boot([note])
    await app.advance(1000)
    const writesBefore = app.chrome.storage.local.writes.length

    await app.typeInNote(note.id, 'same')

    expect(app.chrome.storage.local.writes).toHaveLength(writesBefore)
    expect(stored(app, note.id).updatedAt).toBe(note.updatedAt)
  })

  it('html content round-trips into storage', async () => {
    const note = makeNote()
    const app = await boot([note])

    await app.typeInNote(note.id, '<img src="x.png"><br><b>b</b>')

    expect(stored(app, note.id).msg).toBe(editorOf(app, note.id).innerHTML)
    expect(stored(app, note.id).msg).toBe('<img src="x.png"><br><b>b</b>')
  })

  it('text expansion replaces date== with the date', async () => {
    const note = makeNote({ msg: '' })
    const app = await boot([note])

    await app.typeInNote(note.id, 'date=', '=')
    await app.typeInNote(note.id, 'date==', '=')

    expect(stored(app, note.id).msg).toBe(new Date(NOW).toLocaleDateString())
  })

  it('text expansion fills captured groups', async () => {
    const note = makeNote({ msg: '' })
    const app = await boot([note])

    await app.typeInNote(note.id, 'name_Bob=', '=')
    await app.typeInNote(note.id, 'name_Bob==', '=')

    expect(stored(app, note.id).msg).toBe('Hi sir, Bob &lt;3')
  })

  it('text expansion puts the editor html back through sanitize', async () => {
    const note = makeNote({ msg: '' })
    const app = await boot([note])

    // Html that reached the editor without sanitize (a paste is the browser's own insert).
    const html = '<img src="x.png" onerror="alert(1)"><a href="javascript:alert(1)">a</a>date='
    await app.typeInNote(note.id, html, '=')
    await app.typeInNote(note.id, `${html}=`, '=')

    const editor = editorOf(app, note.id)
    expect(editor.querySelector('[onerror]')).toBeNull()
    expect(editor.querySelector('a').hasAttribute('href')).toBe(false)
    expect(editor.textContent).toContain(new Date(NOW).toLocaleDateString())
  })

  it('mark toggles status', async () => {
    const note = makeNote()
    const app = await boot([note])

    await app.click(`[click-emit="note_mark:${note.id},primary"]`)
    expect(stored(app, note.id).status).toBe('primary')
    expect(app.noteEl(note.id).getAttribute('note-status')).toBe('primary')

    await app.click(`[click-emit="note_mark:${note.id},primary"]`)
    expect(stored(app, note.id).status).toBe('default')
    expect(app.noteEl(note.id).getAttribute('note-status')).toBe('default')
  })

  it('remove empty note deletes it', async () => {
    const empty = makeNote({ msg: '<br> ' })
    const other = makeNote()
    const app = await boot([empty, other])

    await app.click(`[click-emit="note_remove:${empty.id}"]`)

    expect(stored(app, empty.id)).toBeUndefined()
    expect(app.renderedNoteIds()).toEqual([other.id])
  })

  it('remove non-empty note moves it to trash', async () => {
    const note = makeNote()
    const app = await boot([note])
    await app.advance(1000)

    await app.click(`[click-emit="note_remove:${note.id}"]`)

    expect(stored(app, note.id)).toMatchObject({ workspace: -1, removeAt: Date.now(), updatedAt: Date.now() })
    expect(app.renderedNoteIds()).toEqual([])
  })

  it('paste saves msg', async () => {
    const note = makeNote()
    const app = await boot([note])
    await app.advance(1000)

    await app.pasteInNote(note.id, 'pasted <i>text</i>')

    expect(stored(app, note.id)).toMatchObject({ msg: 'pasted <i>text</i>', updatedAt: Date.now() })
  })

  it('resize from the bottom-right corner saves the new size', async () => {
    // baseW / baseH: the size the user gave the note, kept by sort while it has resized it.
    const note = makeNote({ x: 100, y: 100, w: 300, h: 100, baseW: 320, baseH: 110 })
    const app = await boot([note])
    await app.advance(1000)
    // jsdom has no layout: give the note the size the browser would report after the user resized it.
    Object.defineProperty(app.noteEl(note.id), 'offsetWidth', { configurable: true, value: 420 })
    Object.defineProperty(app.noteEl(note.id), 'offsetHeight', { configurable: true, value: 180 })

    await app.mouse('mousedown', `[note-editor-id="${note.id}"]`, { clientX: 395, clientY: 195 })
    await app.mouse('mouseup', null, { clientX: 515, clientY: 275 })

    expect(stored(app, note.id)).toMatchObject({ w: 420, h: 180, updatedAt: Date.now() })
    // The new size is the user's own: sort resizes around it from now on.
    expect(stored(app, note.id)).not.toHaveProperty('baseW')
    expect(stored(app, note.id)).not.toHaveProperty('baseH')
  })

  it('mouseup after a click away from the corner does not resize', async () => {
    const note = makeNote({ x: 100, y: 100, w: 300, h: 100 })
    const app = await boot([note])
    Object.defineProperty(app.noteEl(note.id), 'offsetWidth', { configurable: true, value: 420 })

    await app.mouse('mousedown', `[note-editor-id="${note.id}"]`, { clientX: 200, clientY: 150 })
    await app.mouse('mouseup', null, { clientX: 200, clientY: 150 })

    expect(stored(app, note.id)).toMatchObject({ w: 300, h: 100, updatedAt: note.updatedAt })
  })

  it('right mouse button does not start a drag', async () => {
    const note = makeNote({ x: 100, y: 100 })
    const app = await boot([note])
    const controls = `#noteid_${note.id} .note-controls`

    await app.mouse('mousedown', controls, { clientX: 110, clientY: 110, button: 2 })
    await app.mouse('mousemove', null, { clientX: 500, clientY: 300 })
    await app.mouse('mouseup', null, { clientX: 500, clientY: 300 })

    expect(stored(app, note.id)).toMatchObject({ x: 100, y: 100, updatedAt: note.updatedAt })
  })

  it('note follows the mouse while dragging, kept 20px inside the viewport', async () => {
    const note = makeNote({ x: 100, y: 100 })
    const app = await boot([note])
    const controls = `#noteid_${note.id} .note-controls`

    await app.mouse('mousedown', controls, { clientX: 110, clientY: 110 })
    await app.mouse('mousemove', null, { clientX: 500, clientY: 300 })
    await app.advance(20)
    expect(app.notePosition(note.id)).toEqual({ x: 490, y: 290 })

    await app.mouse('mousemove', null, { clientX: 5000, clientY: -50 })
    await app.advance(20)
    expect(app.notePosition(note.id)).toEqual({ x: 1580, y: 0 })

    // Nothing is saved until the mouse is released.
    expect(stored(app, note.id)).toMatchObject({ x: 100, y: 100 })
  })

  it('drag moves note and clamps to viewport', async () => {
    const note = makeNote({ x: 100, y: 100 })
    const app = await boot([note])
    await app.advance(1000)
    const controls = `#noteid_${note.id} .note-controls`

    await app.mouse('mousedown', controls, { clientX: 110, clientY: 110 })
    await app.mouse('mousemove', null, { clientX: 500, clientY: 300 })
    await app.mouse('mouseup', null, { clientX: 500, clientY: 300 })

    expect(stored(app, note.id)).toMatchObject({ x: 490, y: 290, updatedAt: Date.now() })

    await app.mouse('mousedown', controls, { clientX: 500, clientY: 300 })
    await app.mouse('mousemove', null, { clientX: 5000, clientY: -50 })
    await app.mouse('mouseup', null, { clientX: 5000, clientY: -50 })

    expect(stored(app, note.id)).toMatchObject({ x: 1600, y: 0 })
  })
})

describe('legacy notes left by a migration whose cleanup failed', () => {
  // The legacy keys cannot be removed: the migration wrote the note keys, but `notes` and `version` stay.
  const failLegacyRemove = (chrome) => {
    const { local } = chrome.storage
    const remove = local.remove

    local.remove = (keys, cb) =>
      [keys].flat().includes('notes') ? Promise.reject(new Error('quota')) : remove(keys, cb)
  }

  it.each([
    ['without an index', false],
    ['with an index', true],
  ])('a note deleted since is not brought back by a later boot (%s)', async (_, index) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const kept = makeNote({ msg: 'kept' })
    const gone = makeNote({ msg: '' })
    const first = await boot([kept, gone], { beforeImport: failLegacyRemove })
    expect(first.chrome.storage.local.data.notes).toHaveLength(2)

    await first.click(`[click-emit="note_remove:${gone.id}"]`)
    expect(first.chrome.storage.local.data[`note_${gone.id}`]).toBeUndefined()

    const localStorage = index ? { ...window.localStorage } : { last_clear_trash: String(NOW) }
    const app = await bootApp({ chromeLocal: first.chrome.storage.local.data, rawLocalStorage: localStorage })
    await app.advance(1000)

    expect(app.renderedNoteIds()).toEqual([kept.id])
    expect(app.chrome.storage.local.data[`note_${gone.id}`]).toBeUndefined()
    expect(app.chrome.storage.local.data.notes).toBeUndefined()
  })

  it.each([
    ['without an index', false],
    ['with an index', true],
  ])('a legacy copy without updatedAt never wins over the keyed copy (%s)', async (_, index) => {
    const keyed = makeNote({ msg: 'keyed' })
    const legacy = { ...keyed, msg: 'legacy' }
    delete legacy.updatedAt
    const app = await bootApp({
      chromeLocal: { notes: [legacy], version: NOW - DAY, [`note_${keyed.id}`]: keyed },
      localStorage: { last_clear_trash: NOW, ...(index ? { [`i:${keyed.id}`]: { w: 0, u: keyed.updatedAt } } : {}) },
    })
    await app.advance(1000)

    expect(editorOf(app, keyed.id).innerHTML).toBe('keyed')
    expect(stored(app, keyed.id)).toEqual(keyed)
    expect(app.chrome.storage.local.data.notes).toBeUndefined()
  })
})
