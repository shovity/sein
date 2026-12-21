import { describe, it, expect } from 'vitest'
import { bootApp } from './helpers/bootApp'
import { makeNote, NOW, DAY } from './helpers/fixtures'

const boot = (notes) =>
  bootApp({
    chromeLocal: Object.fromEntries(notes.map((n) => [`note_${n.id}`, n])),
    localStorage: { last_clear_trash: NOW },
  })

const stored = (app, id) => app.storedNotes().find((n) => n.id === id)
const EDITED = NOW - 3 * DAY

describe('editedAt', () => {
  it('typing sets editedAt to the new updatedAt', async () => {
    const note = makeNote({ msg: 'a' })
    const app = await boot([note])
    await app.advance(1000)

    await app.typeInNote(note.id, 'hello')

    const s = stored(app, note.id)
    expect(s.updatedAt).toBeGreaterThan(NOW - DAY)
    expect(s.editedAt).toBe(s.updatedAt)
  })

  it('a new note has editedAt', async () => {
    const app = await boot([])

    await app.menu('#menu_note_add')

    const [s] = app.storedNotes()
    expect(s.editedAt).toBe(s.updatedAt)
  })

  it('pasting text sets editedAt', async () => {
    const note = makeNote({ msg: 'a', editedAt: EDITED })
    const app = await boot([note])
    await app.advance(1000)

    await app.pasteInNote(note.id, 'pasted <i>text</i>')

    const s = stored(app, note.id)
    expect(s.msg).toContain('pasted')
    expect(s.editedAt).toBe(s.updatedAt)
  })

  it('move, mark and sort keep editedAt', async () => {
    const note = makeNote({ msg: 'a', editedAt: EDITED })
    const app = await boot([note])
    await app.advance(1000)
    const controls = `#noteid_${note.id} .note-controls`

    await app.mouse('mousedown', controls, { clientX: 110, clientY: 110 })
    await app.mouse('mousemove', null, { clientX: 500, clientY: 300 })
    await app.mouse('mouseup', null, { clientX: 500, clientY: 300 })
    expect(stored(app, note.id)).toMatchObject({ x: 490, editedAt: EDITED })

    await app.advance(1000)
    await app.click(`[click-emit="note_mark:${note.id},primary"]`)
    expect(stored(app, note.id)).toMatchObject({ status: 'primary', updatedAt: Date.now(), editedAt: EDITED })

    await app.advance(1000)
    await app.openMenu()
    await app.mouse('mousedown', '#menu_sort', { clientX: 0, clientY: 0 })
    await app.mouse('mouseup', null)
    expect(stored(app, note.id)).toMatchObject({ updatedAt: Date.now(), editedAt: EDITED })
  })

  it('removing to the trash keeps editedAt', async () => {
    const note = makeNote({ msg: 'a', editedAt: EDITED })
    const app = await boot([note])

    await app.click(`[click-emit="note_remove:${note.id}"]`)

    expect(stored(app, note.id)).toMatchObject({ workspace: -1, editedAt: EDITED })
  })
})
