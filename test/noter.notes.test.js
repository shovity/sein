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

  it('add note button creates a default note', async () => {
    const app = await boot([])
    vi.spyOn(Math, 'random').mockReturnValue(0.5)
    const versionBefore = app.chrome.storage.local.data.version
    await app.advance(1000)
    const clickedAt = Date.now()

    await app.click('#btn_add_note')

    const notes = app.storedNotes()
    expect(notes).toHaveLength(1)
    expect(notes[0]).toMatchObject({
      id: String(clickedAt),
      msg: '',
      w: 300,
      h: 100,
      workspace: 0,
      status: 'default',
      x: Math.floor(0.5 * (1600 - 500)),
      y: Math.floor(0.5 * (900 - 250)),
    })
    expect(typeof notes[0].updatedAt).toBe('number')
    expect(app.chrome.storage.local.data.version).toBeGreaterThan(versionBefore)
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
    const versionBefore = app.chrome.storage.local.data.version
    await app.advance(1000)

    await app.typeInNote(note.id, 'same')

    expect(app.chrome.storage.local.data.version).toBe(versionBefore)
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
