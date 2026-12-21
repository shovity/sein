import { describe, it, expect, vi, afterEach } from 'vitest'
import { bootApp } from './helpers/bootApp'
import { makeNote, NOW, DAY, SYNC_URL } from './helpers/fixtures'

const TRASH = -1
const SYNC_CONFIG = { log_level: 'error', number_of_workspace: 2, sync_url: SYNC_URL }

// The localStorage index entry of a note, as the app writes it.
const entryOf = (note) => ({
  w: note.workspace,
  u: note.updatedAt,
  ...(note.workspace === TRASH && note.removeAt !== undefined ? { r: note.removeAt } : {}),
})

const indexOf = (notes) => Object.fromEntries(notes.map((note) => [`i:${note.id}`, entryOf(note)]))
const keysOf = (notes) => Object.fromEntries(notes.map((note) => [`note_${note.id}`, note]))

// Boot with the notes stored as note_<id> keys and, unless `index` is false, a matching index.
const boot = ({ notes = [], index = true, localStorage = {}, chromeLocal = {}, ...options } = {}) =>
  bootApp({
    chromeLocal: { ...keysOf(notes), ...chromeLocal },
    localStorage: { last_clear_trash: NOW, ...(index ? indexOf(notes) : {}), ...localStorage },
    ...options,
  })

// Idle callbacks are held until the test runs them, so the background loads do not happen during boot.
let idle = []

const holdIdle = () => {
  idle = []
  window.requestIdleCallback = (cb) => idle.push(cb)
}

const runIdle = async (app) => {
  const pending = idle
  idle = []
  pending.forEach((cb) => cb())
  await app.flush()
}

afterEach(() => {
  delete window.requestIdleCallback
})

const readKeys = (app) => app.chrome.storage.local.reads.flatMap((read) => read.keys ?? [])
const removedKeys = (app) => app.chrome.storage.local.writes.filter((w) => w.op === 'remove').flatMap((w) => w.keys)

const IMAGE = 'a'.repeat(64)

describe('notes index', () => {
  it('boot reads only the current workspace', async () => {
    const a = makeNote({ workspace: 0 })
    const b = makeNote({ workspace: 0 })
    const other = makeNote({ workspace: 1 })
    const trashed = makeNote({ workspace: TRASH, removeAt: NOW - DAY })
    const app = await boot({ notes: [a, b, other, trashed] })

    const [first] = app.chrome.storage.local.reads
    expect([first.keys[0], ...first.keys.slice(1).sort()]).toEqual(['wallpapers', `note_${a.id}`, `note_${b.id}`])
    expect(app.renderedNoteIds().sort()).toEqual([a.id, b.id])
  })

  it('other workspaces load in the background, trash does not', async () => {
    const a = makeNote({ workspace: 0 })
    const other = makeNote({ workspace: 1 })
    const trashed = makeNote({ workspace: TRASH, removeAt: NOW - DAY })
    const app = await boot({ notes: [a, other, trashed] })

    await app.advance(100)

    expect(readKeys(app)).toContain(`note_${other.id}`)
    expect(readKeys(app)).not.toContain(`note_${trashed.id}`)
  })

  it('switching to an unloaded workspace reads it then renders', async () => {
    const a = makeNote({ workspace: 0 })
    const other = makeNote({ workspace: 1 })
    const app = await boot({ notes: [a, other], beforeImport: holdIdle })
    expect(readKeys(app)).not.toContain(`note_${other.id}`)

    await app.switchWorkspace(1)

    expect(readKeys(app)).toContain(`note_${other.id}`)
    expect(app.renderedNoteIds()).toEqual([other.id])
  })

  it('a workspace loaded in the background renders at once on switch', async () => {
    const a = makeNote({ workspace: 0 })
    const other = makeNote({ workspace: 1 })
    const app = await boot({ notes: [a, other] })
    await app.advance(100)
    // Opening the menu reads the wallpaper list, not notes.
    await app.openMenu()
    const reads = app.chrome.storage.local.reads.length

    await app.click('[click-emit="menu_workspace:1"]')

    expect(app.chrome.storage.local.reads).toHaveLength(reads)
    expect(app.renderedNoteIds()).toEqual([other.id])
  })

  it('switching to trash renders notes with images', async () => {
    const a = makeNote({ workspace: 0 })
    const trashed = makeNote({ workspace: TRASH, removeAt: NOW - DAY, msg: `<img data-img="${IMAGE}">` })
    const blob = new Blob(['png'], { type: 'image/png' })
    const app = await boot({ notes: [a, trashed], images: { [IMAGE]: { blob, at: NOW - DAY } } })
    await app.advance(100)
    expect(readKeys(app)).not.toContain(`note_${trashed.id}`)

    await app.switchWorkspace(TRASH)

    expect(app.renderedNoteIds()).toEqual([trashed.id])
    const src = app.noteEl(trashed.id).querySelector('img').getAttribute('src')
    expect(app.objectUrls.get(src)).toBe(blob)
  })

  it('boot reads the images of the current workspace with its notes', async () => {
    const a = makeNote({ workspace: 0, msg: `<img data-img="${IMAGE}">` })
    const blob = new Blob(['png'], { type: 'image/png' })
    const app = await boot({
      notes: [a],
      localStorage: { [`i:${a.id}`]: { ...entryOf(a), img: [IMAGE] } },
      images: { [IMAGE]: { blob, at: NOW - DAY } },
    })

    const src = app.noteEl(a.id).querySelector('img').getAttribute('src')
    expect(app.objectUrls.get(src)).toBe(blob)
  })

  it('missing index rebuilds from a full read', async () => {
    const a = makeNote({ workspace: 0 })
    const other = makeNote({ workspace: 1, msg: `<img data-img="${IMAGE}">` })
    const trashed = makeNote({ workspace: TRASH, removeAt: NOW - DAY })
    const app = await boot({ notes: [a, other, trashed], index: false })

    expect(app.chrome.storage.local.reads[0].keys).toBeNull()
    expect(app.ls(`i:${a.id}`)).toEqual(entryOf(a))
    expect(app.ls(`i:${other.id}`)).toEqual({ ...entryOf(other), img: [IMAGE] })
    expect(app.ls(`i:${trashed.id}`)).toEqual(entryOf(trashed))
    expect(app.renderedNoteIds()).toEqual([a.id])
  })

  it('index is written after the note', async () => {
    const a = makeNote({ workspace: 0 })
    const app = await boot({ notes: [a] })
    const { local } = app.chrome.storage
    const set = local.set.bind(local)
    const releases = []
    vi.spyOn(local, 'set').mockImplementation(
      (items) => new Promise((resolve) => releases.push(() => resolve(set(items)))),
    )

    await app.typeInNote(a.id, 'typed')
    expect(releases).toHaveLength(1)
    expect(app.ls(`i:${a.id}`)).toEqual(entryOf(a))

    releases[0]()
    await app.flush()

    expect(app.ls(`i:${a.id}`).u).toBe(local.data[`note_${a.id}`].updatedAt)
    expect(app.ls(`i:${a.id}`).u).toBeGreaterThan(a.updatedAt)
  })

  it('a failed write leaves the index alone', async () => {
    const a = makeNote({ workspace: 0 })
    const app = await boot({ notes: [a] })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(app.chrome.storage.local, 'set').mockRejectedValue(new Error('quota'))

    await app.typeInNote(a.id, 'typed')

    expect(app.ls(`i:${a.id}`)).toEqual(entryOf(a))
  })

  it('removing a note drops its index entry after the remove', async () => {
    const a = makeNote({ workspace: 0, msg: '' })
    const app = await boot({ notes: [a] })

    await app.click(`[click-emit="note_remove:${a.id}"]`)

    expect(app.chrome.storage.local.data[`note_${a.id}`]).toBeUndefined()
    expect(app.ls(`i:${a.id}`)).toBeUndefined()
  })

  it('note key missing from index is found in the background', async () => {
    const a = makeNote({ workspace: 0 })
    const lost = makeNote({ workspace: 0 })
    const app = await boot({ notes: [a], chromeLocal: keysOf([lost]), beforeImport: holdIdle })
    expect(app.ls(`i:${lost.id}`)).toBeUndefined()
    expect(app.renderedNoteIds()).toEqual([a.id])

    await runIdle(app)

    expect(app.ls(`i:${lost.id}`)).toEqual(entryOf(lost))
    expect(app.renderedNoteIds().sort()).toEqual([a.id, lost.id].sort())
  })

  it('index entry for a missing note is dropped', async () => {
    const a = makeNote({ workspace: 0 })
    const gone = makeNote({ workspace: 0 })
    const goneElsewhere = makeNote({ workspace: 1 })
    const app = await boot({ notes: [a], localStorage: indexOf([gone, goneElsewhere]) })

    await app.advance(100)

    expect(app.ls(`i:${gone.id}`)).toBeUndefined()
    expect(app.ls(`i:${goneElsewhere.id}`)).toBeUndefined()
    expect(app.ls(`i:${a.id}`)).toEqual(entryOf(a))
    expect(app.renderedNoteIds()).toEqual([a.id])
  })

  it('a stale index entry is fixed when its note is read', async () => {
    const a = makeNote({ workspace: 0, updatedAt: NOW - 1000 })
    const app = await boot({ notes: [a], localStorage: { [`i:${a.id}`]: { w: 0, u: NOW - DAY } } })

    expect(app.ls(`i:${a.id}`)).toEqual(entryOf(a))
  })

  it('note moved away by another tab is not deleted', async () => {
    const a = makeNote({ workspace: 0 })
    const b = makeNote({ workspace: 0 })
    const other = makeNote({ workspace: 1 })
    const app = await boot({
      notes: [a, b, other],
      // Workspace 1 is still being read when the change comes in.
      beforeImport: (chrome) => {
        const get = chrome.storage.local.get.bind(chrome.storage.local)
        vi.spyOn(chrome.storage.local, 'get').mockImplementation((keys, cb) =>
          Array.isArray(keys) && keys.includes(`note_${other.id}`) ? new Promise(() => {}) : get(keys, cb),
        )
      },
    })
    await app.advance(100)

    const moved = { ...a, workspace: 1, updatedAt: NOW + 1 }
    app.chrome.storage.local.data[`note_${a.id}`] = moved
    app.chrome.simulateExternalChange({ [`note_${a.id}`]: { oldValue: a, newValue: moved } })
    await app.advance(500)
    await app.typeInNote(b.id, 'typed')
    await app.advance(5000)

    expect(removedKeys(app)).not.toContain(`note_${a.id}`)
    expect(app.renderedNoteIds()).toEqual([b.id])
    expect(app.chrome.storage.local.data[`note_${a.id}`]).toEqual(moved)
  })

  it('note moved to the unloaded trash by another tab leaves memory and storage alone', async () => {
    const a = makeNote({ workspace: 0, msg: 'text' })
    const b = makeNote({ workspace: 0 })
    const app = await boot({ notes: [a, b] })
    await app.advance(100)

    const moved = { ...a, workspace: TRASH, removeAt: NOW, updatedAt: NOW + 1 }
    app.chrome.storage.local.data[`note_${a.id}`] = moved
    app.chrome.simulateExternalChange({ [`note_${a.id}`]: { oldValue: a, newValue: moved } })
    await app.advance(500)
    await app.typeInNote(b.id, 'typed')
    await app.advance(5000)

    expect(removedKeys(app)).not.toContain(`note_${a.id}`)
    expect(app.renderedNoteIds()).toEqual([b.id])
    expect(app.chrome.storage.local.data[`note_${a.id}`]).toEqual(moved)
  })

  it('note moved away by another tab while its workspace is read is not taken stale', async () => {
    const a = makeNote({ workspace: 0 })
    const moving = makeNote({ workspace: 1, msg: `<img data-img="${IMAGE}">` })
    const app = await boot({
      notes: [a, moving],
      localStorage: { [`i:${moving.id}`]: { ...entryOf(moving), img: [IMAGE] } },
      // The images never come: workspace 1 is taken in only once the image wait gives up.
      beforeImport: () => vi.spyOn(indexedDB, 'open').mockImplementation(() => ({})),
    })
    expect(readKeys(app)).toContain(`note_${moving.id}`)

    const moved = { ...moving, workspace: TRASH, removeAt: NOW, updatedAt: NOW + 1 }
    app.chrome.storage.local.data[`note_${moving.id}`] = moved
    app.chrome.simulateExternalChange({ [`note_${moving.id}`]: { oldValue: moving, newValue: moved } })
    await app.advance(500)

    await app.switchWorkspace(1)
    expect(app.renderedNoteIds()).toEqual([])

    await app.advance(5000)
    expect(app.chrome.storage.local.data[`note_${moving.id}`]).toEqual(moved)
    expect(app.chrome.storage.local.writes.filter((w) => w.keys.includes(`note_${moving.id}`))).toEqual([])
  })

  it('legacy notes left by a failed migration are migrated by a later boot', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const legacy = makeNote({ workspace: 0, msg: 'legacy only' })
    const keyed = makeNote({ workspace: 0 })
    const first = await bootApp({
      chromeLocal: { notes: [legacy], version: NOW - DAY, [`note_${keyed.id}`]: keyed },
      localStorage: { last_clear_trash: NOW },
      beforeImport: (chrome) => vi.spyOn(chrome.storage.local, 'set').mockRejectedValue(new Error('quota')),
    })
    await first.advance(100)
    expect(first.chrome.storage.local.data.notes).toEqual([legacy])

    const app = await bootApp({
      chromeLocal: first.chrome.storage.local.data,
      rawLocalStorage: { ...window.localStorage },
    })
    await app.advance(100)

    expect(app.renderedNoteIds().sort()).toEqual([legacy.id, keyed.id].sort())
    expect(app.chrome.storage.local.data[`note_${legacy.id}`]).toEqual(legacy)
    expect(app.chrome.storage.local.data.notes).toBeUndefined()
    expect(app.ls(`i:${legacy.id}`)).toEqual(entryOf(legacy))
  })

  it('tab keeps its workspace when another tab switches', async () => {
    const a = makeNote({ workspace: 0 })
    const other = makeNote({ workspace: 1 })
    const app = await boot({ notes: [a, other] })
    await app.advance(100)

    window.localStorage.workspace = '1'
    await app.typeInNote(a.id, 'typed')
    await app.menu('#menu_note_add')
    // Something that renders the board again.
    app.chrome.simulateExternalChange({ note_9000: { newValue: makeNote({ id: '9000', workspace: 0 }) } })
    await app.advance(500)

    const added = app.storedNotes().find((note) => ![a.id, other.id, '9000'].includes(note.id))
    expect(added.workspace).toBe(0)
    expect(app.renderedNoteIds().sort()).toEqual([a.id, added.id, '9000'].sort())
    await app.openMenu()
    expect(document.querySelector('#menu_workspaces .active').textContent).toBe('0')
  })

  it('switching writes the workspace for the next tab', async () => {
    const app = await boot({ notes: [makeNote()] })

    await app.switchWorkspace(1)

    expect(app.ls('workspace')).toBe(1)
  })

  it('push selects by index and reads unloaded notes', async () => {
    const a = makeNote({ workspace: 0, updatedAt: NOW - 7200e3 })
    const trashed = makeNote({ workspace: TRASH, removeAt: NOW - 600e3, updatedAt: NOW - 600e3 })
    const app = await boot({
      notes: [a, trashed],
      localStorage: { config: SYNC_CONFIG, push_date: NOW - 3600e3, pull_date: NOW },
      beforeImport: holdIdle,
    })

    const [post] = app.fetch.requests.filter((r) => r.method === 'POST')
    expect(post.body.notes).toEqual([trashed])
  })

  it('pull merges by index', async () => {
    const a = makeNote({ workspace: 0, updatedAt: NOW - 7200e3 })
    const other = makeNote({ workspace: 1, msg: 'local', updatedAt: NOW - 1800e3 })
    const stale = makeNote({ workspace: 1, msg: 'local stale', updatedAt: NOW - 1800e3 })
    const bystander = makeNote({ workspace: 1, msg: 'not pulled', updatedAt: NOW - DAY })
    const incoming = { ...other, msg: 'server', updatedAt: NOW - 60e3 }
    const app = await boot({
      notes: [a, other, stale, bystander],
      localStorage: { config: SYNC_CONFIG, push_date: NOW, pull_date: NOW - 3600e3 },
      fetch: { GET: { data: [{ raw: incoming }, { raw: { ...stale, msg: 'older', updatedAt: NOW - DAY } }] } },
      beforeImport: holdIdle,
    })

    const [get] = app.fetch.requests.filter((r) => r.method === 'GET')
    const exclude = new URL(get.url).searchParams.get('exclude').split(',').sort()
    expect(exclude).toEqual([`${other.id}:${other.updatedAt}`, `${stale.id}:${stale.updatedAt}`].sort())

    const { data } = app.chrome.storage.local
    expect(data[`note_${other.id}`]).toEqual(incoming)
    expect(app.ls(`i:${other.id}`)).toEqual(entryOf(incoming))
    expect(data[`note_${stale.id}`].msg).toBe('local stale')
    expect(app.renderedNoteIds()).toEqual([a.id])
    // Only the pulled note of a workspace not loaded is read (to check it against its stored copy).
    expect(readKeys(app)).toContain(`note_${other.id}`)
    expect(readKeys(app)).not.toContain(`note_${bystander.id}`)

    await runIdle(app)
    await app.switchWorkspace(1)
    expect(app.noteEl(other.id).querySelector('.note-editor').innerHTML).toBe('server')
  })

  it('clearTrash reads only the expired candidates the index lists, never the whole trash', async () => {
    const a = makeNote({ workspace: 0 })
    const old = makeNote({ workspace: TRASH, removeAt: NOW - 31 * DAY })
    const recent = makeNote({ workspace: TRASH, removeAt: NOW - 29 * DAY })
    const app = await boot({ notes: [a, old, recent], localStorage: { last_clear_trash: NOW - 2 * DAY } })
    await app.advance(100)

    const { data } = app.chrome.storage.local
    expect(data[`note_${old.id}`]).toBeUndefined()
    expect(app.ls(`i:${old.id}`)).toBeUndefined()
    expect(data[`note_${recent.id}`]).toEqual(recent)
    expect(app.ls(`i:${recent.id}`)).toEqual(entryOf(recent))
    expect(readKeys(app)).toContain(`note_${old.id}`)
    expect(readKeys(app)).not.toContain(`note_${recent.id}`)
  })

  it('clearTrash keeps a note the index wrongly lists as expired trash, and fixes its entry', async () => {
    const a = makeNote({ workspace: 0 })
    // Restored from the trash, but its entry was never rewritten (a tab closed between the two writes).
    const restored = makeNote({ workspace: 0, msg: 'restored', updatedAt: NOW - DAY })
    const app = await boot({
      notes: [a, restored],
      localStorage: {
        last_clear_trash: NOW - 2 * DAY,
        [`i:${restored.id}`]: { w: TRASH, u: NOW - 40 * DAY, r: NOW - 40 * DAY },
      },
      beforeImport: holdIdle,
    })
    await app.advance(100)

    const { data } = app.chrome.storage.local
    expect(data[`note_${restored.id}`]).toEqual(restored)
    expect(removedKeys(app)).not.toContain(`note_${restored.id}`)
    expect(app.ls(`i:${restored.id}`)).toEqual(entryOf(restored))
  })

  it('pull never replaces a stored note of an unloaded workspace with an older server copy', async () => {
    const a = makeNote({ workspace: 0 })
    const local = makeNote({ workspace: 1, msg: 'local newer', updatedAt: NOW - 60e3 })
    const older = { ...local, msg: 'server older', updatedAt: NOW - 600e3 }
    const app = await boot({
      notes: [a, local],
      localStorage: {
        config: SYNC_CONFIG,
        push_date: NOW,
        pull_date: NOW - 3600e3,
        // Stale: a write whose entry was never updated.
        [`i:${local.id}`]: { w: 1, u: NOW - DAY },
      },
      fetch: { GET: { data: [{ raw: older }] } },
      beforeImport: holdIdle,
    })

    const { data } = app.chrome.storage.local
    expect(data[`note_${local.id}`]).toEqual(local)
    expect(app.ls(`i:${local.id}`)).toEqual(entryOf(local))
  })

  it('a failed index write drops the old entry instead of leaving it wrong', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const note = makeNote({ workspace: 0, msg: 'before' })
    const app = await boot({ notes: [note], beforeImport: holdIdle })
    expect(app.ls(`i:${note.id}`)).toEqual(entryOf(note))

    // localStorage out of quota for index writes.
    const real = window.localStorage
    const full = new Proxy(real, {
      get: (target, key) => (typeof target[key] === 'function' ? target[key].bind(target) : target[key]),
      set: (target, key, value) => {
        if (String(key).startsWith('i:')) {
          throw new DOMException('full', 'QuotaExceededError')
        }
        target[key] = value
        return true
      },
    })
    const descriptor = Object.getOwnPropertyDescriptor(window, 'localStorage')
    Object.defineProperty(window, 'localStorage', { configurable: true, get: () => full })

    try {
      await app.typeInNote(note.id, 'after')
      await app.flush()
    } finally {
      Object.defineProperty(window, 'localStorage', descriptor)
    }

    expect(app.chrome.storage.local.data[`note_${note.id}`].msg).toBe('after')
    expect(app.ls(`i:${note.id}`)).toBeUndefined()
    warn.mockRestore()
  })

  it('wallpaper legacy check uses getKeys', async () => {
    const a = makeNote({ workspace: 0 })
    const app = await boot({
      notes: [a],
      localStorage: { wallpapers: [{ slot: 0, url: 'img/w0.jpg', video: 'video/w0.mp4', active: true }] },
      chromeLocal: {
        wallpapers: [{ url: 'img/w0.jpg', video: 'video/w0.mp4', active: true }],
        wallpaper_videos_3: 'video/w3.mp4',
      },
    })
    await app.advance(100)

    expect(app.chrome.storage.local.data.wallpaper_videos_3).toBeUndefined()
    expect(app.chrome.storage.local.reads.filter((read) => read.keys === null)).toEqual([])
  })
})

describe('changes other tabs make while boot reads', () => {
  // Another tab writes right after the head script started the boot read, before the noter listens for changes.
  const writeDuringBootRead = (changes) => (chrome) => {
    const { local } = chrome.storage
    const get = local.get
    let first = true

    local.get = (...args) => {
      const result = get(...args)

      if (first) {
        first = false

        for (const [key, value] of Object.entries(changes)) {
          if (value === undefined) {
            delete local.data[key]
          } else {
            local.data[key] = value
          }
        }

        chrome.simulateExternalChange(
          Object.fromEntries(Object.entries(changes).map(([key, newValue]) => [key, { newValue }])),
        )
      }

      return result
    }
  }

  it.each([
    ['with an index', true],
    ['without an index', false],
  ])('are not missed (%s)', async (_, index) => {
    const edited = makeNote({ msg: 'old' })
    const removed = makeNote({ msg: 'removed elsewhere' })
    const newer = { ...edited, msg: 'newer', updatedAt: NOW }
    const created = makeNote({ msg: 'created elsewhere', updatedAt: NOW })
    const app = await boot({
      notes: [edited, removed],
      index,
      beforeImport: writeDuringBootRead({
        [`note_${edited.id}`]: newer,
        [`note_${created.id}`]: created,
        [`note_${removed.id}`]: undefined,
      }),
    })
    await app.advance(1000)

    expect(app.renderedNoteIds().sort()).toEqual([edited.id, created.id].sort())
    expect(app.noteEl(edited.id).querySelector('.note-editor').innerHTML).toBe('newer')

    // Typing edits the newer copy, never the one the boot read.
    await app.typeInNote(edited.id, 'newer!')
    expect(app.chrome.storage.local.data[`note_${edited.id}`].msg).toBe('newer!')
    expect(app.chrome.storage.local.data[`note_${created.id}`]).toEqual(created)
    expect(app.chrome.storage.local.data[`note_${removed.id}`]).toBeUndefined()
  })
})

describe('pull with a failing write', () => {
  it('shows and keeps the pulled notes of this tab when the unloaded ones cannot be written', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    holdIdle()
    const shown = makeNote({ workspace: 0, msg: 'old' })
    const away = makeNote({ workspace: 1, msg: 'away' })
    const pulledShown = { ...shown, msg: 'pulled', updatedAt: NOW - 1000 }
    const pulledAway = { ...away, msg: 'pulled away', updatedAt: NOW - 1000 }
    const app = await boot({
      notes: [shown, away],
      localStorage: { config: SYNC_CONFIG, push_date: NOW, pull_date: NOW - 3600e3 },
      fetch: { GET: { data: [{ raw: pulledShown }, { raw: pulledAway }] } },
      beforeImport: (chrome) => {
        const { local } = chrome.storage
        const set = local.set
        local.set = (items, cb) => (`note_${away.id}` in items ? Promise.reject(new Error('quota')) : set(items, cb))
      },
    })
    await app.advance(100)

    expect(app.noteEl(shown.id).querySelector('.note-editor').innerHTML).toBe('pulled')
    expect(app.chrome.storage.local.data[`note_${shown.id}`]).toEqual(pulledShown)
    expect(app.chrome.storage.local.data[`note_${away.id}`]).toEqual(away)
    // The next pull brings them again.
    expect(app.ls('pull_date')).toBe(NOW - 3600e3)
  })
})
