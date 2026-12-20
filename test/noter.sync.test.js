import { describe, it, expect } from 'vitest'
import { bootApp } from './helpers/bootApp'
import { makeNote, NOW, DAY, SYNC_URL } from './helpers/fixtures'

const SYNC_CONFIG = { log_level: 'error', number_of_workspace: 2, sync_url: SYNC_URL }

const boot = ({ notes = [], localStorage = {}, fetch } = {}) =>
  bootApp({
    chromeLocal: { notes, version: NOW - DAY },
    localStorage: { config: SYNC_CONFIG, last_clear_trash: NOW, ...localStorage },
    fetch,
  })

const posts = (app) => app.fetch.requests.filter((r) => r.method === 'POST')
const gets = (app) => app.fetch.requests.filter((r) => r.method === 'GET')

describe('push', () => {
  it('no sync_url means no requests', async () => {
    const note = makeNote()
    const app = await bootApp({ chromeLocal: { notes: [note], version: NOW - DAY } })

    await app.typeInNote(note.id, 'changed')
    await app.advance(5000)

    expect(app.fetch.requests).toHaveLength(0)
  })

  it('boot pushes notes changed since push_date', async () => {
    const old = makeNote({ updatedAt: NOW - 7200e3 })
    const fresh = makeNote({ updatedAt: NOW - 600e3 })
    const blank = makeNote({ updatedAt: NOW - 600e3, msg: '' })
    const app = await boot({
      notes: [old, fresh, blank],
      localStorage: { push_date: NOW - 3600e3, pull_date: NOW },
    })

    const [request] = app.fetch.requests
    expect(request).toMatchObject({ method: 'POST', url: 'https://sync.test/api' })
    expect(request.headers).toMatchObject({ 'X-Secret': 's3cret', 'Content-Type': 'application/json' })
    expect(request.body.notes.map((n) => n.id)).toEqual([fresh.id])
    expect(request.body.notes[0]).toEqual(fresh)
    expect(app.ls('push_date')).toBe(NOW)
  })

  it('nothing to push still advances push_date', async () => {
    const old = makeNote({ updatedAt: NOW - 7200e3 })
    const app = await boot({ notes: [old], localStorage: { push_date: NOW - 3600e3, pull_date: NOW } })

    expect(posts(app)).toHaveLength(0)
    expect(app.ls('push_date')).toBe(NOW)
  })

  it('edits are batched into one POST', async () => {
    const note = makeNote()
    const app = await boot({ notes: [note], localStorage: { push_date: NOW, pull_date: NOW } })
    app.fetch.requests.length = 0

    await app.typeInNote(note.id, 'one')
    await app.advance(100)
    await app.typeInNote(note.id, 'two')
    await app.advance(100)
    await app.typeInNote(note.id, 'three')
    expect(posts(app)).toHaveLength(0)

    await app.advance(5000)

    expect(posts(app)).toHaveLength(1)
    expect(posts(app)[0].body.notes).toEqual([expect.objectContaining({ id: note.id, msg: 'three' })])
  })

  it('server error on push still advances push_date', async () => {
    const note = makeNote()
    const app = await boot({ notes: [note], localStorage: { push_date: NOW, pull_date: NOW } })
    app.fetch.respond('POST', { error: 'x' }, 500)
    await app.advance(1000)

    await app.typeInNote(note.id, 'lost')
    const editedAt = Date.now()
    await app.advance(5000)

    expect(posts(app)).toHaveLength(1)
    // CURRENT BEHAVIOR: push ignores the HTTP status, so a failed push is never retried.
    expect(app.ls('push_date')).toBeGreaterThan(editedAt)
  })

  it('a note whose push failed is left out of the next push', async () => {
    const first = makeNote()
    const second = makeNote()
    const app = await boot({ notes: [first, second], localStorage: { push_date: NOW, pull_date: NOW } })
    app.fetch.respond('POST', { error: 'x' }, 500)
    await app.advance(1000)
    await app.typeInNote(first.id, 'lost')
    await app.advance(5000)

    app.fetch.respond('POST', { ok: true })
    await app.typeInNote(second.id, 'saved')
    await app.advance(5000)

    // CURRENT BEHAVIOR: the edit pushed during the 500 is never sent again.
    expect(posts(app)).toHaveLength(2)
    expect(posts(app)[1].body.notes.map((n) => n.id)).toEqual([second.id])
  })
})

describe('pull', () => {
  it('boot pulls with date and exclude', async () => {
    const l1 = makeNote({ updatedAt: NOW - 1800e3 })
    const l2 = makeNote({ updatedAt: NOW - 7200e3 })
    const app = await boot({ notes: [l1, l2], localStorage: { push_date: NOW, pull_date: NOW - 3600e3 } })

    const [request] = gets(app)
    expect(request.url).toBe(`https://sync.test/api?date=${NOW - 3600e3}&exclude=${l1.id}:${NOW - 1800e3}`)
    expect(request.headers).toMatchObject({ 'X-Secret': 's3cret' })
  })

  it('pull merges by newest updatedAt', async () => {
    const l1 = makeNote({ msg: 'local', updatedAt: NOW - 1800e3 })
    const l2 = makeNote({ msg: 'local', updatedAt: NOW - 7200e3 })
    const l3 = makeNote({ msg: 'new from server', updatedAt: NOW - 60e3 })
    const app = await boot({
      notes: [l1, l2],
      localStorage: { push_date: NOW, pull_date: NOW - 3600e3 },
      fetch: {
        GET: {
          data: [
            { raw: { ...l2, msg: 'server', updatedAt: NOW - 300e3 } },
            { raw: l3 },
            { raw: { ...l1, msg: 'stale', updatedAt: NOW - DAY } },
          ],
        },
      },
    })

    const byId = Object.fromEntries(app.storedNotes().map((n) => [n.id, n]))
    expect(byId[l1.id].msg).toBe('local')
    expect(byId[l2.id].msg).toBe('server')
    expect(byId[l3.id].msg).toBe('new from server')
    expect(app.noteEl(l2.id).querySelector('.note-editor').innerHTML).toBe('server')
    expect(app.renderedNoteIds().sort()).toEqual([l1.id, l2.id, l3.id].sort())
    expect(app.ls('pull_date')).toBe(NOW)
  })

  it('pulled note of another workspace is stored but not rendered', async () => {
    const remote = makeNote({ workspace: 1, updatedAt: NOW - 60e3 })
    const app = await boot({
      localStorage: { push_date: NOW, pull_date: NOW - 3600e3 },
      fetch: { GET: { data: [{ raw: remote }] } },
    })

    expect(app.storedNotes().map((n) => n.id)).toEqual([remote.id])
    expect(app.renderedNoteIds()).toEqual([])
  })

  it('pull within cooldown sends no GET', async () => {
    const app = await boot({ notes: [makeNote()], localStorage: { push_date: NOW, pull_date: NOW - 1000 } })

    expect(gets(app)).toHaveLength(0)
  })

  it('first pull with no pull_date', async () => {
    const app = await boot({ notes: [makeNote({ updatedAt: NOW - 60e3 })], localStorage: { push_date: NOW } })

    // CURRENT BEHAVIOR: exclude is empty because `updatedAt >= +undefined` (NaN) is always false.
    expect(gets(app)[0].url).toBe('https://sync.test/api?date=0&exclude=')
  })
})

describe('cross-tab sync', () => {
  const bootWith = async () => {
    const note = makeNote()
    const app = await bootApp({
      chromeLocal: { notes: [note], version: NOW - DAY },
      localStorage: { last_clear_trash: NOW },
    })
    await app.advance(500)
    return { app, note }
  }

  const editorText = (app, id) => app.noteEl(id).querySelector('.note-editor').innerHTML

  it('newer note from another tab is applied', async () => {
    const { app, note } = await bootWith()

    app.chrome.simulateExternalChange({ note_9000: { newValue: makeNote({ id: '9000' }) } })
    await app.advance(500)

    expect(app.renderedNoteIds()).toContain('9000')
    expect(app.renderedNoteIds()).toContain(note.id)
  })

  it('remote change with equal or older updatedAt is ignored', async () => {
    const { app, note } = await bootWith()

    for (const updatedAt of [note.updatedAt, note.updatedAt - 1000]) {
      app.chrome.simulateExternalChange({ [`note_${note.id}`]: { newValue: { ...note, msg: 'remote', updatedAt } } })
      await app.advance(500)
    }

    expect(editorText(app, note.id)).toBe(note.msg)
  })

  it('newer change to a known note replaces it', async () => {
    const { app, note } = await bootWith()

    app.chrome.simulateExternalChange({
      [`note_${note.id}`]: { newValue: { ...note, msg: 'remote', updatedAt: note.updatedAt + 1 } },
    })
    await app.advance(500)

    expect(editorText(app, note.id)).toBe('remote')
  })

  it('remote removal removes the note', async () => {
    const { app, note } = await bootWith()

    app.chrome.simulateExternalChange({ [`note_${note.id}`]: { oldValue: note } })
    await app.advance(500)

    expect(app.renderedNoteIds()).not.toContain(note.id)
  })

  it('remote change to another note is applied and not echoed', async () => {
    const { app, note } = await bootWith()
    const other = makeNote({ id: '9001' })
    await app.typeInNote(note.id, 'typed')

    app.chrome.simulateExternalChange({ note_9001: { newValue: { ...other, updatedAt: Date.now() + 1 } } })
    await app.advance(500)
    await app.typeInNote(note.id, 'typed again')

    expect(app.renderedNoteIds()).toEqual(expect.arrayContaining([note.id, '9001']))
    const { writes } = app.chrome.storage.local
    expect(writes.filter((w) => w.keys.includes('note_9001'))).toEqual([])
  })

  it('non-local namespace is ignored', async () => {
    const { app, note } = await bootWith()

    app.chrome.simulateExternalChange({ note_9000: { newValue: makeNote({ id: '9000' }) } }, 'sync')
    await app.advance(500)

    expect(app.renderedNoteIds()).toEqual([note.id])
  })
})
