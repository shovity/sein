import storage from './core/storage'
import logger from './core/logger'
import event from './core/event'
import util from './core/util'
import modal from './modal'
import preload from './core/preload'
import images from './core/images'
import noteIndex from './core/noteIndex'
import { WORKSPACES } from './core/workspaces'
import { dataUrlToBlob, blobToDataUrl } from './core/dataUrl'
import { imageRefs, extractImages, serialize, attachImages, inlineImages, sanitize } from './core/noteHtml'

const TRASH = -1
const DAY = 864e5
const TRASH_TTL = 30 * DAY
const CLEAR_TRASH_COOLDOWN = 8e7

// How long a render waits for its notes' images before it shows them without (they attach once read).
const IMAGES_WAIT = 300

// Orphan images are collected this long after boot, in the background.
const GC_DELAY = 5000

// Notes read at a time when the background check finds notes the index lacks.
const RECONCILE_BATCH = 50

// Gap kept between notes by sort, and its margin from the top and left edges.
const SPACING = 10

// Size of the bottom-right corner of an editor that starts a resize.
const RESIZE_HANDLE = 15

const noter = {
  pull_cooldown: 10000,

  call: {
    move: util.raf(),
    sync: util.throttle(),
    push: util.debounce(1000),
  },

  eqCodeReady: null,

  // The notes this tab has read: those of the workspaces in `loaded` (see loadWorkspace), and any other one read
  // along the way. The others are only in chrome.storage.local, listed in the index (core/noteIndex.js).
  notes: [],

  // The workspace this tab shows. Its own: read from storage.workspace once at boot and written to both on a switch,
  // so a switch in another tab does not move this one.
  workspace: 0,

  // The workspaces whose notes are all in `notes`.
  loaded: new Set(),

  // Ids of the notes deleted here (removed, or purged from the trash) whose keys the next flush removes. Only these
  // are removed: a note missing from `notes` for any other reason (its workspace was never read, another tab moved
  // it away) stays stored.
  deleted: new Set(),

  // id -> updatedAt of each note as last written to (or read from) chrome.storage.local.
  saved: new Map(),

  // hash -> object URL of each note image this tab has read, made once per hash (see core/noteHtml.js).
  imageUrls: new Map(),
}

const NOTE_PREFIX = 'note_'

// Written (the time it ran) with the note keys a legacy migration writes, and removed with the legacy keys: while the
// legacy `notes` array is still stored after its notes have their own keys, a legacy note without a key that has not
// changed since then is one deleted since, never a note to bring back.
export const LEGACY_MIGRATED = 'notes_migrated'
const LEGACY_KEYS = ['notes', 'version', LEGACY_MIGRATED]

// Whether a legacy note goes to its own key: it has none (and was not deleted since a migration that wrote the keys),
// or it is strictly newer than its key's copy. An undefined updatedAt is never newer.
const legacyWins = (legacy, keyed, migratedAt) =>
  keyed ? legacy.updatedAt > keyed.updatedAt : !(migratedAt && !(legacy.updatedAt > migratedAt))

const currentWorkspace = () => noter.workspace

// workspace -> its load in progress (see loadWorkspace). A workspace being loaded already takes the changes of other
// tabs, so none made during its read is missed.
const loading = new Map()
const accepts = (workspace) => noter.loaded.has(workspace) || loading.has(workspace)

// id -> the latest value (undefined once removed) other tabs wrote for a note while notes were being read here: a
// read may return an older copy than that.
const changedDuringRead = new Map()
let reads = 0

const track = async (work) => {
  reads++

  try {
    return await work()
  } finally {
    if (!--reads) {
      changedDuringRead.clear()
    }
  }
}

// Ids are strings in notes and in the DOM; `==` also matches one given as a number.
const findIndex = (id) => noter.notes.findIndex((note) => note.id == id)
// Mark a note changed. flush finds changes by updatedAt, so it always moves forward, even within one millisecond.
const touch = (note) => {
  note.updatedAt = Math.max(Date.now(), (note.updatedAt || 0) + 1)
}

// A change to the note's content by the user: also marks when it was last edited (the palette's Recent notes).
const edit = (note) => {
  touch(note)
  note.editedAt = note.updatedAt
}

const findNote = (id) => noter.notes.find((note) => note.id == id)
const noteElement = (id) => document.getElementById(`noteid_${id}`)

// storage.config.sync_url is `<url>#<secret>`.
const syncTarget = () => {
  const [url, secret] = storage.config.sync_url.split('#')
  return { url, secret }
}

const noteKeys = (local) => Object.keys(local).filter((key) => key.startsWith(NOTE_PREFIX))

// Read the images `notes` reference that this tab has no URL for yet. Never throws: an image it cannot read shows
// without its `src`.
noter.ensureImages = async (notes) => {
  const missing = [...new Set(notes.flatMap((note) => imageRefs(note.msg)))].filter((h) => !noter.imageUrls.has(h))

  if (!missing.length) {
    return
  }

  try {
    takeImages(await images.getMany(missing))
  } catch (error) {
    logger.error('Note images could not be read', error)
  }
}

// Give URLs to images already read (hash -> Blob).
const takeImages = (blobs) => {
  for (const [hash, blob] of blobs) {
    if (!noter.imageUrls.has(hash)) {
      noter.imageUrls.set(hash, URL.createObjectURL(blob))
    }
  }
}

// Wait for ensureImages, at most IMAGES_WAIT: the board must not wait on a stuck IndexedDB. Images read later are
// attached to the notes on the board then. `preloaded` (a promise of hash -> Blob, see core/preload.js) is taken
// first, so only the images it lacks are read.
const ensureImagesSoon = async (notes, preloaded) => {
  let timer = null
  const reading = Promise.resolve(preloaded)
    .then((blobs) => {
      if (blobs) {
        takeImages(blobs)
        util.mark('sein:note-images')
      }
    })
    .then(() => noter.ensureImages(notes))
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve(true), IMAGES_WAIT)
  })

  const late = await Promise.race([reading.then(() => false), timeout])
  clearTimeout(timer)

  if (late) {
    reading.then(() => attachImages(window.note_box, noter.imageUrls))
  }
}

// A copy of `note` with its inline (`data:`) images stored and referenced, as the boot migration does. updatedAt is
// kept: it is the same note, in its stored form.
const withStoredImages = async (note) => {
  if (!note?.msg?.includes('data:')) {
    return note
  }

  const { msg } = await extractImages(note.msg)
  return msg === note.msg ? note : { ...note, msg }
}

// Have flush write a note that changed form but not content (its images stored apart). Its updatedAt is kept: sync
// must never take the rewrite for an edit, which would let this copy win over newer edits made elsewhere. The entry
// stays in `saved` (only its value is cleared), so a removal from another tab meanwhile still applies here.
const rewrite = (note) => {
  noter.saved.set(String(note.id), undefined)
}

// Store the inline (`data:`) images of the loaded notes and reference them instead (notes from before images were
// stored apart, or whose image could not be stored then): at a full boot, and in the background of every boot. Each
// note is rewritten only after its images are stored, and only if it has not changed meanwhile.
const migrateImages = async () => {
  const migrated = []

  for (const { id, msg } of noter.notes.filter((note) => note.msg?.includes('data:'))) {
    const result = await extractImages(msg)
    const note = findNote(id)

    if (result.msg !== msg && note?.msg === msg) {
      note.msg = result.msg
      rewrite(note)
      migrated.push(note)
    }
  }

  if (!migrated.length) {
    return
  }

  await noter.ensureImages(migrated)

  // The board showed these notes with their inline images: show them from the store, so that edits keep the references.
  for (const note of migrated) {
    noteElement(note.id)?.replaceWith(noter.createElement(note))
  }

  noter.save()
}

// Build noter.notes from everything in chrome.storage.local (one `note_<id>` key per note). Notes still in the legacy
// `notes` array are moved to their own keys (see legacyWins); the legacy keys are removed only once the new ones are
// written.
noter.load = async (local) => {
  const byId = new Map()
  const legacy = Array.isArray(local.notes) ? local.notes.filter((note) => note?.id !== undefined) : []
  const migrated = {}

  const keyed = new Map(noteKeys(local).map((key) => [String(local[key].id), local[key]]))

  for (const note of legacy) {
    const id = String(note.id)

    if (legacyWins(note, keyed.get(id), local[LEGACY_MIGRATED])) {
      byId.set(id, note)
      migrated[NOTE_PREFIX + note.id] = note
    } else if (keyed.has(id)) {
      byId.set(id, keyed.get(id))
    }
  }

  for (const [id, note] of keyed) {
    if (!byId.has(id)) {
      byId.set(id, note)
    }
  }

  noter.notes = [...byId.values()]
  noter.saved = new Map(noter.notes.map((note) => [String(note.id), note.updatedAt]))

  // Every note has been read: every workspace is loaded.
  noter.loaded = new Set([TRASH, ...Array(WORKSPACES).keys(), ...noter.notes.map((note) => note.workspace)])

  // Show the notes first: a failing migration write must not leave the board empty. Their images come with them.
  const workspace = currentWorkspace()
  await ensureImagesSoon(noter.notes.filter((note) => note.workspace === workspace))
  noter.render()
  util.mark('sein:notes-rendered')

  // The index, from the notes as stored.
  for (const key of noteKeys(local)) {
    indexStored(local[key])
  }

  try {
    if ('notes' in local) {
      await chrome.storage.local.set({ ...migrated, [LEGACY_MIGRATED]: Date.now() })
      Object.values(migrated).forEach(indexStored)
    }

    if (LEGACY_KEYS.some((key) => key in local)) {
      await chrome.storage.local.remove(LEGACY_KEYS)
    }
  } catch (error) {
    // The legacy keys stay: the background check (reconcile) of every boot retries.
    logger.error('Notes migration failed', error)
  }

  try {
    await migrateImages()
  } catch (error) {
    logger.error('Note images migration failed', error)
  }
}

// Set the index entry of a note to how it is stored (just read or written), unless the entry is newer: a write that
// resolved after this read or write has updated it already.
const indexStored = (note) => {
  if (note?.id !== undefined && !(noteIndex.get(note.id)?.u > note.updatedAt)) {
    noteIndex.set(note)
  }
}

// The notes `local` (a read) holds for `listed` (id -> the index entry it was read for, if any), their index entries
// fixed. The entry of a note no longer stored is dropped, unless it changed after it was listed (a newer write).
const settle = (listed, local) => {
  const notes = []

  for (const [id, entry] of listed) {
    const note = local[NOTE_PREFIX + id]

    if (note?.id !== undefined) {
      indexStored(note)
      notes.push(note)
    } else if (noteIndex.get(id)?.u === entry?.u) {
      noteIndex.remove(id)
    }
  }

  return notes
}

const readNotes = async (listed) =>
  listed.size ? settle(listed, await chrome.storage.local.get([...listed.keys()].map((id) => NOTE_PREFIX + id))) : []

// Take notes read from storage into memory: each one new here, or newer than the copy here. Returns those taken.
const adopt = (stored) => {
  const taken = []

  for (const read of stored) {
    const id = String(read.id)
    let note = read

    // Changed by another tab since the read: removed, or moved to a workspace not loaded here, it is not taken.
    if (changedDuringRead.has(id)) {
      const latest = changedDuringRead.get(id)

      if (!latest || latest.updatedAt >= read.updatedAt) {
        if (!latest || !accepts(latest.workspace)) {
          continue
        }

        note = latest
      }
    }

    const index = findIndex(id)

    if (noter.deleted.has(id) || (index >= 0 && !(note.updatedAt > noter.notes[index].updatedAt))) {
      continue
    }

    noter.notes.splice(index < 0 ? noter.notes.length : index, 1, note)
    noter.saved.set(id, note.updatedAt)
    taken.push(note)
  }

  return taken
}

const inWorkspace = (workspace) => noter.notes.filter((note) => note.workspace === workspace)

// Show the current workspace as memory now holds it, at once: a board left showing older copies would let an edit
// write them back over the newer ones. Images not read yet attach once read.
const renderNow = () => {
  noter.render()
  noter.ensureImages(inWorkspace(currentWorkspace())).then(() => attachImages(window.note_box, noter.imageUrls))
}

// Read the notes the index lists in `workspace`, with their images, into memory. Resolves with the notes taken.
noter.loadWorkspace = (workspace) => {
  if (noter.loaded.has(workspace)) {
    return Promise.resolve([])
  }

  if (!loading.has(workspace)) {
    const load = track(async () => {
      const listed = new Map([...noteIndex.entries()].filter(([, entry]) => entry.w === workspace))
      const notes = await readNotes(listed)
      await ensureImagesSoon(notes)

      const taken = adopt(notes)
      noter.loaded.add(workspace)
      return taken
    }).finally(() => loading.delete(workspace))

    loading.set(workspace, load)
  }

  return loading.get(workspace)
}

// Read every workspace the index lists, except the trash (the palette searches them all). Never rejects.
noter.loadAll = async () => {
  const workspaces = new Set([...noteIndex.entries()].map(([, entry]) => entry.w).filter((w) => w !== TRASH))

  await Promise.all(
    [...workspaces].map((workspace) =>
      noter.loadWorkspace(workspace).catch((error) => logger.error(`Workspace ${workspace} could not be read`, error)),
    ),
  )
}

// Notes taken in the background that belong on the board: show them.
const renderIfShown = (notes) => {
  if (notes.some((note) => note.workspace === currentWorkspace())) {
    renderNow()
  }
}

// Boot: notes come from the read boot started (see core/preload.js). Without an index, everything was read.
noter.fetch = async () => {
  const boot = preload()

  if (boot.full) {
    const local = await track(async () => {
      const read = { ...(await boot.local) }
      util.mark('sein:notes-data')

      // Changed by other tabs since the read started: the read may hold an older copy, or a note removed since.
      for (const [id, latest] of changedDuringRead) {
        const key = NOTE_PREFIX + id

        if (!latest) {
          delete read[key]
        } else if (!(read[key]?.updatedAt > latest.updatedAt)) {
          read[key] = latest
        }
      }

      return read
    })

    return noter.load(local)
  }

  const workspace = currentWorkspace()

  const load = track(async () => {
    const local = await boot.local
    util.mark('sein:notes-data')

    const notes = settle(boot.notes, local)
    await ensureImagesSoon(
      notes.filter((note) => note.workspace === workspace),
      boot.images,
    )

    adopt(notes)
    noter.loaded.add(workspace)
  })

  loading.set(workspace, load)

  try {
    await load
  } finally {
    loading.delete(workspace)
  }

  noter.render()
  util.mark('sein:notes-rendered')
}

// The legacy `notes` array still stored (a boot migration that failed): its notes newer than their own key, or with
// none, are written to their keys and indexed, then the legacy keys go. A boot with an index never reads it otherwise.
const migrateLegacy = async () => {
  const { notes, [LEGACY_MIGRATED]: migratedAt } = await chrome.storage.local.get(['notes', LEGACY_MIGRATED])
  const legacy = Array.isArray(notes) ? notes.filter((note) => note?.id !== undefined) : []
  const stored = legacy.length ? await chrome.storage.local.get(legacy.map((note) => NOTE_PREFIX + note.id)) : {}
  const migrated = legacy.filter((note) => legacyWins(note, stored[NOTE_PREFIX + note.id], migratedAt))

  try {
    if (legacy.length) {
      await chrome.storage.local.set({
        ...Object.fromEntries(migrated.map((note) => [NOTE_PREFIX + note.id, note])),
        [LEGACY_MIGRATED]: Date.now(),
      })
      migrated.forEach(indexStored)
    }

    await chrome.storage.local.remove(LEGACY_KEYS)
  } catch (error) {
    logger.error('Notes migration failed', error)
    return
  }

  renderIfShown(adopt(migrated.filter((note) => findNote(note.id) || accepts(note.workspace))))
}

// The index against the stored keys, in the background: entries whose note is gone are dropped, and notes it lacks
// are read (a batch at a time), indexed, and taken in when their workspace is loaded.
const reconcile = async () => {
  // Listed before the keys are read: an entry is written only once its note is stored, so a listed note missing
  // from the keys has been removed since.
  const entries = noteIndex.entries()
  const keys = await chrome.storage.local.getKeys()

  if (LEGACY_KEYS.some((key) => keys.includes(key))) {
    await migrateLegacy()
  }

  const stored = keys.filter((key) => key.startsWith(NOTE_PREFIX)).map((key) => key.slice(NOTE_PREFIX.length))
  const present = new Set(stored)

  for (const [id, entry] of entries) {
    if (!present.has(id) && noteIndex.get(id)?.u === entry.u) {
      noteIndex.remove(id)
    }
  }

  const unindexed = stored.filter((id) => !entries.has(id))

  for (let i = 0; i < unindexed.length; i += RECONCILE_BATCH) {
    const listed = new Map(unindexed.slice(i, i + RECONCILE_BATCH).map((id) => [id, undefined]))
    const taken = await track(async () =>
      adopt((await readNotes(listed)).filter((note) => findNote(note.id) || accepts(note.workspace))),
    )

    renderIfShown(taken)
  }
}

// After the first render: load the other workspaces (never the trash, read only when shown), then check the index.
const background = async () => {
  const indexed = [...noteIndex.entries().values()].map((entry) => entry.w)
  const workspaces = [...new Set([...Array(WORKSPACES).keys(), ...indexed])]
    .filter((w) => w !== TRASH)
    .sort((a, b) => a - b)

  for (const workspace of workspaces) {
    try {
      renderIfShown(await noter.loadWorkspace(workspace))
    } catch (error) {
      logger.error(`Workspace ${workspace} could not be read`, error)
    }
  }

  try {
    await reconcile()
  } catch (error) {
    logger.error('Notes index check failed', error)
  }

  // A full boot has just run it (noter.load).
  if (preload().full) {
    return
  }

  try {
    await migrateImages()
  } catch (error) {
    logger.error('Note images migration failed', error)
  }
}

// Replace every note (a restore): the new notes are written, then the old note keys go. A failed write leaves the old
// notes stored.
noter.replaceAll = async (notes) => {
  const items = Object.fromEntries(notes.map((note) => [NOTE_PREFIX + note.id, note]))
  const keys = noteKeys(await chrome.storage.local.get(null)).filter((key) => !(key in items))

  if (notes.length) {
    await chrome.storage.local.set(items)
  }

  if (keys.length) {
    await chrome.storage.local.remove(keys)
  }

  noter.saved = new Map()
  noter.deleted = new Set()
  noter.notes = notes

  noter.saved = new Map(notes.map((note) => [String(note.id), note.updatedAt]))
  noter.render()
}

// Write what changed since the last write: notes whose updatedAt differs, and remove the notes deleted here. The index
// follows each write once it has resolved; a failed write leaves it alone.
const flush = () => {
  const set = {}
  const remove = []
  // The notes as written, for their index entries.
  const written = []
  // What `saved` held before this flush, to roll back when a write fails (so the next save retries).
  const previous = new Map()

  for (const note of noter.notes) {
    const id = String(note.id)

    if (noter.saved.get(id) !== note.updatedAt) {
      set[NOTE_PREFIX + id] = note
      written.push({ ...note })
      previous.set(id, { before: noter.saved.get(id), written: note.updatedAt })
      noter.saved.set(id, note.updatedAt)
    }
  }

  // A note deleted here and back since (pulled, or from another tab) stays.
  for (const id of noter.deleted) {
    if (!findNote(id)) {
      remove.push(NOTE_PREFIX + id)
      previous.set(id, { before: noter.saved.get(id), removed: true })
      noter.saved.delete(id)
    }
  }

  noter.deleted.clear()

  const rollback = (error, failed) => {
    logger.error('Noter save failed', error)

    for (const id of failed) {
      const { before, written, removed } = previous.get(id)

      // Leave entries alone that something else (a newer save, a sync) has updated meanwhile.
      if (removed) {
        if (!noter.saved.has(id) && !findNote(id)) {
          noter.deleted.add(id)

          if (before !== undefined) {
            noter.saved.set(id, before)
          }
        }
      } else if (noter.saved.get(id) === written) {
        noter.saved.set(id, before)
      }
    }
  }

  const write = (op, arg, keys, done) => {
    const failed = keys.map((key) => key.slice(NOTE_PREFIX.length))

    try {
      Promise.resolve(chrome.storage.local[op](arg)).then(done, (error) => rollback(error, failed))
    } catch (error) {
      rollback(error, failed)
    }
  }

  if (written.length) {
    write('set', set, Object.keys(set), () => written.forEach(indexStored))
  }

  if (remove.length) {
    write('remove', remove, remove, () => remove.forEach((key) => noteIndex.remove(key.slice(NOTE_PREFIX.length))))
  }

  logger.debug('noter: Noter save:', noter.notes)
}

// Every change bumps note.updatedAt, which is how flush finds it. Batched once per microtask, so all the changes of
// one event are written together, and nothing waits on a timer.
let flushScheduled = false

noter.save = () => {
  noter.call.push.execute(noter.push)

  if (!flushScheduled) {
    flushScheduled = true

    queueMicrotask(() => {
      flushScheduled = false
      flush()
    })
  }
}

noter.createObject = (note) => ({
  msg: '',
  x: Math.floor(Math.random() * (holder.w_w - 500)),
  y: Math.floor(Math.random() * (holder.w_h - 250)),
  w: 300,
  h: 100,
  workspace: noter.workspace,
  status: 'default',
  ...note,
})

// An element with these attributes and, if given, this text.
const make = (tag, attrs, text) => {
  const el = document.createElement(tag)

  for (const [name, value] of Object.entries(attrs)) {
    el.setAttribute(name, value)
  }

  if (text !== undefined) {
    el.textContent = text
  }

  return el
}

noter.createElement = (note) => {
  const dom = document.createElement('div')

  dom.id = `noteid_${note.id}`
  dom.style.transform = `translate(${note.x}px, ${note.y}px)`
  dom.setAttribute('note-status', note.status || 'default')

  // Built with DOM calls, not from html: a note's fields come from storage and sync, and its html is sanitized.
  const controls = make('div', { 'class': 'note-controls', 'note-move-id': note.id })
  controls.append(make('div', { 'class': 'note-remove', 'click-emit': `note_remove:${note.id}` }, '\u00d7'))

  const rainbow = make('div', { class: 'note-rainbow' })

  for (const status of ['primary', 'success', 'danger']) {
    rainbow.append(make('div', { 'click-emit': `note_mark:${note.id},${status}` }))
  }

  const editor = make('div', {
    'class': 'note-editor',
    'contenteditable': 'true',
    'spellcheck': 'false',
    'note-editor-id': note.id,
    'style': `width:${note.w}px;height:${note.h - 20}px`,
  })
  editor.append(sanitize(note.msg))

  dom.append(controls, rainbow, editor)

  attachImages(dom, noter.imageUrls)
  noter.handleHashtag(dom)

  return dom
}

// Add a new note: give it an id, keep it and show it.
noter.add = (note) => {
  note.id = Date.now().toString()
  edit(note)
  noter.notes.push(note)

  window.note_box.appendChild(noter.createElement(note))
}

// Show the notes of the current workspace, built off-document and swapped in at once.
noter.render = () => {
  const workspace = currentWorkspace()
  const fragment = document.createDocumentFragment()

  for (const note of noter.notes) {
    if (note.workspace === workspace) {
      fragment.appendChild(noter.createElement(note))
    }
  }

  window.note_box.replaceChildren(fragment)

  logger.debug('noter: Render note', noter.notes)
}

// Replace the text expansion codes (holder.code_tables) in an editor, keeping the caret in place.
noter.handleEqcode = (editor) => {
  const sel = window.getSelection()
  const marker = document.createElement('span')
  marker.id = 'caret-marker'
  marker.appendChild(document.createTextNode('​'))
  sel.getRangeAt(0).insertNode(marker)

  const string = editor.innerHTML

  // Each match is applied to the original text, so when several codes match, the last one wins.
  for (const { code, value } of holder.code_tables) {
    const regex = new RegExp(code)
    const result = string.match(regex)

    if (result) {
      const codeValue = result.slice(1).reduce((text, group) => text.replace('$', group), value)
      // Re-parsed html is data like any note html: it goes back through sanitize, never straight into innerHTML.
      editor.replaceChildren(sanitize(string.replace(regex, codeValue)))
    }
  }

  const newMarker = document.getElementById('caret-marker')

  if (newMarker) {
    const range = document.createRange()
    range.setStartAfter(newMarker)
    range.collapse(true)
    newMarker.remove()
    sel.removeAllRanges()
    sel.addRange(range)
  }
}

// A #mono hashtag near the start of a note switches it to a monospace font.
noter.handleHashtag = (dom) => {
  const head = dom.querySelector('.note-editor').innerHTML.slice(0, 256)
  const hashtags = head.match(/#[a-z0-9_]{1,12}/gi) || []

  dom.className = hashtags.includes('#mono') ? 'note note-ffm' : 'note'
}

// Delete an empty note (or one in the trash); move any other note to the trash. An element whose note has left
// memory (see renderNow) is only taken off the board.
noter.remove = (id) => {
  const index = findIndex(id)
  const note = noter.notes[index]

  if (!note) {
    noteElement(id)?.remove()
    return
  }

  if (currentWorkspace() === TRASH || !note.msg.replace(/(<br>)| /g, '')) {
    noter.notes.splice(index, 1)
    noter.deleted.add(String(note.id))
  } else {
    note.workspace = TRASH
    note.removeAt = Date.now()
    touch(note)
  }

  noteElement(id).remove()

  noter.save()
}

noter.mark = (id, status) => {
  const note = findNote(id)

  if (!note) {
    return
  }

  note.status = note.status === status ? 'default' : status
  touch(note)

  noteElement(id).setAttribute('note-status', note.status)
  noter.save()
}

noter.handleOnChange = ({ target, key }) => {
  const id = target.getAttribute('note-editor-id')

  if (!id) {
    return
  }

  const note = findNote(id)

  if (!note || note.msg === serialize(target)) {
    return
  }

  noter.handleHashtag(target.parentElement)

  // A code is expanded on every second `=` typed.
  if (key === '=') {
    if (noter.eqCodeReady) {
      noter.handleEqcode(target)
    }

    noter.eqCodeReady = !noter.eqCodeReady
  }

  note.msg = serialize(target)
  edit(note)

  noter.save()
}

// Store an image and give it this tab's URL. Resolves with its hash once it is stored.
const storeImage = async (blob) => {
  const hash = await images.put(blob)

  if (!noter.imageUrls.has(hash)) {
    noter.imageUrls.set(hash, URL.createObjectURL(blob))
  }

  return hash
}

// A pasted image: `{ hash }` once stored, or `{ src }` (a data URL) when it could not be.
const imageElement = ({ hash, src }) => {
  const img = document.createElement('img')

  if (hash) {
    img.setAttribute('data-img', hash)
    img.src = noter.imageUrls.get(hash)
  } else {
    img.src = src
  }

  return img
}

const imageHtml = ({ hash, src }) => (hash ? `<img data-img="${hash}">` : `<img src="${src}">`)

// Pasted image files: stored first, then inserted where the caret was, then the note is saved. One that cannot be
// stored goes in inline (the paste's default action is already prevented): the images migration stores it later.
const pasteImageFiles = async (editor, files, range) => {
  const id = editor.getAttribute('note-editor-id')
  const pasted = []

  for (const file of files) {
    try {
      pasted.push({ hash: await storeImage(file) })
    } catch (error) {
      logger.error('Pasted image could not be stored', error)

      try {
        pasted.push({ src: await blobToDataUrl(file) })
      } catch (readError) {
        logger.error('Pasted image could not be read', readError)
      }
    }
  }

  if (!pasted.length) {
    return
  }

  // The note may have been rendered again meanwhile.
  const target = editor.isConnected ? editor : noteElement(id)?.querySelector('.note-editor')

  if (!target) {
    const note = findNote(id)

    if (note) {
      note.msg += pasted.map(imageHtml).join('')
      edit(note)
      noter.save()
    }

    return
  }

  const fragment = document.createDocumentFragment()
  const imgs = pasted.map(imageElement)
  fragment.append(...imgs)

  if (range && target.contains(range.commonAncestorContainer)) {
    range.deleteContents()
    range.insertNode(fragment)
    range.setStartAfter(imgs.at(-1))
    range.collapse(true)

    const sel = window.getSelection()
    sel.removeAllRanges()
    sel.addRange(range)
  } else {
    target.appendChild(fragment)
  }

  noter.handleOnChange({ target })
}

// Inline images pasted as html: each is stored, then referenced, then the note is saved. Skipped once the editor has
// left the page or its note is gone (rendered again, removed): saving it then would write what is no longer shown.
const storePastedImages = async (editor) => {
  const live = () => editor.isConnected && findNote(editor.getAttribute('note-editor-id'))

  if (!live()) {
    return
  }

  for (const img of editor.querySelectorAll('img[src^="data:"]')) {
    try {
      const hash = await storeImage(dataUrlToBlob(img.getAttribute('src')))
      img.setAttribute('data-img', hash)
      img.src = noter.imageUrls.get(hash)
    } catch (error) {
      logger.error('Pasted image could not be stored', error)
    }
  }

  if (live()) {
    noter.handleOnChange({ target: editor })
  }
}

// A clipboard of images only (a screenshot, a copied image): no text, and html, if any, that is a lone <img>. Office
// apps put a picture of the selection next to its text: that paste is the text, so it takes the default path.
const onlyImages = (clipboardData) => {
  if (clipboardData.getData('text/plain')) {
    return false
  }

  const html = clipboardData.getData('text/html')

  if (!html) {
    return true
  }

  const template = document.createElement('template')
  template.innerHTML = html
  template.content.querySelectorAll('meta,style,link,title,script').forEach((el) => el.remove())

  return template.content.querySelectorAll('img').length === 1 && !template.content.textContent.trim()
}

noter.handlePaste = (event) => {
  const editor = event.target.closest?.('[note-editor-id]')

  if (!editor) {
    return
  }

  const files = [...(event.clipboardData?.files || [])].filter((file) => file.type.startsWith('image/'))

  if (files.length && onlyImages(event.clipboardData)) {
    event.preventDefault()

    const sel = window.getSelection()
    const range = sel.rangeCount ? sel.getRangeAt(0).cloneRange() : null
    pasteImageFiles(editor, files, range)
    return
  }

  // The pasted content is in the editor only after the paste event's default action.
  setTimeout(() => storePastedImages(editor))
}

// The updatedAt of a note here: in memory, or else in the index (a note not loaded).
const localUpdatedAt = (id) => findNote(id)?.updatedAt ?? noteIndex.get(id)?.u

noter.pull = async () => {
  if (!storage.config.sync_url) {
    return
  }

  const pullDate = storage.pull_date

  if (pullDate > Date.now() - noter.pull_cooldown) {
    return
  }

  const { url, secret } = syncTarget()
  const now = Date.now()

  // Notes changed here since the last pull, loaded or not: the server leaves out its copy if it is the same version.
  const versions = new Map([...noteIndex.entries()].map(([id, entry]) => [id, entry.u]))

  for (const note of noter.notes) {
    versions.set(String(note.id), note.updatedAt)
  }

  const exclude = [...versions]
    .filter(([, updatedAt]) => updatedAt >= +pullDate)
    .map(([id, updatedAt]) => `${id}:${updatedAt}`)
    .join(',')

  const response = await fetch(`${url}?date=${pullDate || 0}&exclude=${exclude}`, {
    method: 'GET',
    headers: { 'X-Secret': secret },
  })

  const { data } = await response.json()

  if (data?.length) {
    const isNewer = (note) => {
      const updatedAt = localUpdatedAt(note.id)
      return !updatedAt || updatedAt < note.updatedAt
    }

    // Inline images of the newer notes are stored first, so the notes are kept in their stored form.
    const pulled = []

    for (const { raw: note } of data) {
      if (isNewer(note)) {
        pulled.push(await withStoredImages(note))
      }
    }

    // Keep the newest of each note, checked again: a note may have changed here meanwhile. A note of a workspace
    // this tab has not loaded is written as it is, and indexed once written.
    const changed = []
    const unloaded = []

    for (const note of pulled) {
      if (!isNewer(note)) {
        continue
      }

      const index = findIndex(note.id)

      if (index >= 0 || accepts(note.workspace)) {
        noter.notes.splice(index < 0 ? noter.notes.length : index, 1, note)
        changed.push(note)
      } else {
        unloaded.push(note)
      }
    }

    // Shown and saved even when the unloaded notes cannot be written below.
    if (changed.length) {
      noter.save()
      renderNow()
    }

    if (unloaded.length) {
      try {
        // Checked against the stored copies, not the index (a cache, maybe stale): a stored copy as new or newer
        // stays, and its index entry is fixed.
        const stored = await chrome.storage.local.get(unloaded.map((note) => NOTE_PREFIX + note.id))
        const newer = unloaded.filter((note) => {
          const local = stored[NOTE_PREFIX + note.id]

          if (local?.updatedAt >= note.updatedAt) {
            indexStored(local)
            return false
          }

          return true
        })

        if (newer.length) {
          await chrome.storage.local.set(Object.fromEntries(newer.map((note) => [NOTE_PREFIX + note.id, note])))
          newer.forEach(indexStored)
        }
      } catch (error) {
        // pull_date stays, so the next pull brings them again.
        logger.error('Pulled notes could not be saved', error)
        return
      }
    }
  }

  storage.pull_date = now
}

// The notes changed since push_date: those in memory, and those the index lists that are not loaded (read here).
const notesToPush = async (pushDate) => {
  const notes = noter.notes.filter((note) => +note.updatedAt > pushDate)
  const listed = new Map([...noteIndex.entries()].filter(([id, entry]) => entry.u > pushDate && !findNote(id)))
  const ids = new Set(notes.map((note) => String(note.id)))

  for (const note of await readNotes(listed)) {
    if (+note.updatedAt > pushDate && !ids.has(String(note.id))) {
      notes.push(note)
    }
  }

  return notes.filter((note) => note.msg)
}

noter.push = async () => {
  if (!storage.config.sync_url) {
    return
  }

  const pushDate = +storage.push_date || 0
  const now = Date.now()
  const { url, secret } = syncTarget()
  let notes

  try {
    notes = await notesToPush(pushDate)
  } catch (error) {
    // push_date stays, so the next push sends these notes.
    logger.error('Notes could not be read for push', error)
    return
  }

  // The next push_date: a note that cannot be sent now keeps it below its updatedAt, so the next push sends it.
  let pushedTo = now

  if (notes.length) {
    // The server keeps notes as they were before images were stored apart: each image goes inline in the copy sent.
    // A note whose images cannot be read is left for the next push; the others go now.
    const results = await Promise.allSettled(
      notes.map(async (note) => ({ ...note, msg: await inlineImages(note.msg) })),
    )
    const sent = []

    results.forEach((result, i) => {
      if (result.status === 'fulfilled') {
        sent.push(result.value)
      } else {
        logger.error('Note images could not be read for push', result.reason)
        pushedTo = Math.min(pushedTo, +notes[i].updatedAt - 1)
      }
    })

    if (!sent.length) {
      return
    }

    await fetch(url, {
      method: 'POST',
      body: JSON.stringify({ notes: sent }),
      headers: {
        'Content-Type': 'application/json',
        'X-Secret': secret,
      },
    })
  }

  storage.push_date = pushedTo
}

// Purge notes that have been in the trash for over TRASH_TTL, at most once per CLEAR_TRASH_COOLDOWN. The trash is
// not loaded for it: the index (`r`, their removeAt) names the candidates not in memory, and only those are read. A
// note is purged only if its stored copy is expired trash (the index may be stale: a note restored from the trash
// whose entry was not written); the entries of the others are fixed by the read.
noter.clearTrash = async () => {
  const now = Date.now()

  if (storage.last_clear_trash > now - CLEAR_TRASH_COOLDOWN) {
    return
  }

  storage.last_clear_trash = now

  const expired = (note) => note?.workspace === TRASH && !(note.removeAt > now - TRASH_TTL)
  const purge = (id) => {
    const index = findIndex(id)

    if (index >= 0) {
      noter.notes.splice(index, 1)
    }

    noter.deleted.add(String(id))
  }

  noter.notes.filter(expired).forEach((note) => purge(note.id))

  try {
    await track(async () => {
      const listed = new Map(
        [...noteIndex.entries()].filter(
          ([id, entry]) => expired({ workspace: entry.w, removeAt: entry.r }) && !findNote(id),
        ),
      )

      for (const read of await readNotes(listed)) {
        const id = String(read.id)
        // Changed by another tab since the read, or loaded here meanwhile: that copy decides.
        const latest = changedDuringRead.has(id) ? changedDuringRead.get(id) : read
        const loaded = findNote(id)

        if (expired(latest) && (!loaded || expired(loaded))) {
          purge(id)
        }
      }
    })
  } catch (error) {
    logger.error('Trash could not be read', error)
  }

  noter.save()
}

// Delete the stored images no note references, at most once per CLEAR_TRASH_COOLDOWN. The references come from the
// notes themselves (one full read), not from anything derived from them. An image younger than a day stays: it may
// have just been pasted in another tab whose note is not written yet.
noter.gcImages = async () => {
  const now = Date.now()

  if (storage.last_gc_images > now - CLEAR_TRASH_COOLDOWN) {
    return
  }

  storage.last_gc_images = now

  try {
    const local = await chrome.storage.local.get(null)
    const notes = [...noteKeys(local).map((key) => local[key]), ...(Array.isArray(local.notes) ? local.notes : [])]
    const used = new Set(notes.flatMap((note) => imageRefs(note?.msg)))
    const stale = [...(await images.all())].filter(([hash, { at }]) => !used.has(hash) && at < now - DAY)

    // A note of this tab may have taken one up since the read; one stored again since (in any tab) is spared by the
    // removal itself.
    const inUse = new Set(noter.notes.flatMap((note) => imageRefs(note.msg)))
    await images.removeStale(
      stale.map(([hash]) => hash).filter((hash) => !inUse.has(hash)),
      now - DAY,
    )
  } catch (error) {
    logger.error('Note images cleanup failed', error)
  }
}

/**
 * Sort helpers
 * ============
 *
 * Notes are packed with MaxRects: the free space is a list of maximal free rectangles, so a note can fill any
 * hole left between the notes placed before it. Each note is inflated by SPACING on its right and bottom and
 * packed into the bin [SPACING, width + SPACING) x [SPACING, height + SPACING): that keeps SPACING between
 * notes and as the top and left margin, with x + w <= width and y + h <= height.
 */

// Offset of each extra layer, used when the notes do not all fit, so the notes underneath stay visible.
const LAYER_OFFSET = 30

// Random orders sort tries on top of the fixed ones, in every area. Fewer when there are many notes, so that
// all the packing stays under SORT_BUDGET note placements.
const SORT_TRIES = 30
const SORT_BUDGET = 1e5
const SORT_SEED = 12345

// Sort also packs into narrower areas (shares of the screen width), which gives column-first layouts that
// still fit tightly; LEFT_PULL then rewards the layouts whose notes sit further left.
const SORT_WIDTHS = [1, 0.9, 0.8, 0.7, 0.6, 0.5, 0.4]

// And into shorter areas (px cut off the bottom): a column that breaks a little earlier often leaves fewer
// holes, as when dragging the sort button up a little.
// Cuts up to 500px were tried on 560 varied workspaces: past 150px they won in under 2% of them, left as much
// trapped space, and cost up to twice the time.
const SORT_HEIGHT_CUTS = [0, 30, 60, 90, 120, 150]

// How strongly sort pulls the notes to the left, against leaving holes: 0 = the tightest layout wherever it
// lies, 0.5 = left with few holes, 1 = a little further left for about 20% more trapped space (and 3 in 10
// fewer exact tilings), 2 = strongly left.
const LEFT_PULL = 0.5

// Sort may resize a note by up to these shares of the size the user gave it (its height fitted to its text):
// narrower or shorter to fit a spot, wider or taller to close a hole next to it. Never below the editor's minimum
// size (300px wide, 80px plus the 20px top bar high), and never so small that its text needs a scrollbar.
// Tried on 500 workspaces, widths 15-30% by heights 15-35%: layouts with no hole at all level off at 94% from
// 20% by 30%; more only resizes more notes, by more. Less leaves holes in up to 16% of them.
const SIZE_FLEX_W = 0.2
const SIZE_FLEX_H = 0.3
const MIN_W = 300
const MIN_H = 100
const CONTROLS_H = 20

// The narrower widths sort tries, as shares of the note's own width, down to 1 - SIZE_FLEX_W.
const WIDTH_STEPS = [1, 0.95, 0.9, 0.85, 0.8]

// How much more a hole that resizing cannot fill costs than the same area of notes.
const HOLE_WEIGHT = 16

const containsRect = (a, b) => b.x >= a.x && b.y >= a.y && b.x + b.w <= a.x + a.w && b.y + b.h <= a.y + a.h

// The free rectangles once `rect` is taken: each one it cuts splits into up to 4 maximal pieces, then pieces
// inside another piece are dropped.
const splitFree = (free, rect) => {
  const pieces = []

  for (const f of free) {
    if (rect.x >= f.x + f.w || rect.x + rect.w <= f.x || rect.y >= f.y + f.h || rect.y + rect.h <= f.y) {
      pieces.push(f)
      continue
    }

    if (rect.x > f.x) {
      pieces.push({ x: f.x, y: f.y, w: rect.x - f.x, h: f.h })
    }

    if (rect.x + rect.w < f.x + f.w) {
      pieces.push({ x: rect.x + rect.w, y: f.y, w: f.x + f.w - rect.x - rect.w, h: f.h })
    }

    if (rect.y > f.y) {
      pieces.push({ x: f.x, y: f.y, w: f.w, h: rect.y - f.y })
    }

    if (rect.y + rect.h < f.y + f.h) {
      pieces.push({ x: f.x, y: rect.y + rect.h, w: f.w, h: f.y + f.h - rect.y - rect.h })
    }
  }

  return pieces.filter(
    (a, i) => !pieces.some((b, j) => j !== i && containsRect(b, a) && (!containsRect(a, b) || j < i)),
  )
}

// Lexicographic order of two keys (arrays of numbers): smaller wins.
const compareKeys = (a, b) => {
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) {
      return a[i] - b[i]
    }
  }

  return 0
}

// Rank of a free spot for a note of inflated size w x h: smaller wins. `box` is the extent of the notes
// placed so far in the first layer, `binW` x `binH` the extent of the bin.
const PLACEMENTS = [
  // Topmost row first, then leftmost.
  (x, y) => [y, x],
  // Leftmost column first, then topmost.
  (x, y) => [x, y],
  // Smallest bounding box relative to the bin (a block growing from the corner), then top-left inside it.
  (x, y, w, h, box, binW, binH) => [Math.max(Math.max(box.w, x + w) / binW, Math.max(box.h, y + h) / binH), y, x],
]

const ORDERS = [
  (a, b) => b.h - a.h || b.w - a.w,
  (a, b) => b.w * b.h - a.w * a.h || b.h - a.h,
  (a, b) => b.w - a.w || b.h - a.h,
  (a, b) => Math.max(b.w, b.h) - Math.max(a.w, a.h) || b.w * b.h - a.w * a.h,
]

// Seeded random numbers (mulberry32): sort tries the same orders every time, so the same notes always get
// the same layout.
const seededRandom = (seed) => () => {
  seed = (seed + 0x6d2b79f5) >>> 0
  let t = seed
  t = Math.imul(t ^ (t >>> 15), t | 1)
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

// The staircase up-left of the notes: the union of [0, x] x [0, y] over the notes' bottom-right corners
// (notes inflated by SPACING). Its area is the notes' own area plus every hole left above or left of them: the
// smaller, the tighter the notes sit in the corner. Kept as its outer corners, x ascending (so y descending).
const addCorner = (steps, x, y) => {
  if (steps.some((step) => step.x >= x && step.y >= y)) {
    return steps
  }

  return [...steps.filter((step) => step.x > x || step.y > y), { x, y }].sort((a, b) => a.x - b.x)
}

const stepsArea = (steps) => steps.reduce((area, step, i) => area + (step.x - (steps[i - 1]?.x ?? 0)) * step.y, 0)

// The least height of a note at width `w`: that of the widest measured width up to `w` (text only gets taller
// on a narrower note). Undefined below its narrowest width.
const minHeight = (item, w) => item.widths.find((option) => option.w <= w)?.minH

// The size a note gets in the free rectangle `f`: its own, made narrower or shorter (down to its minimum) when the
// rectangle is too small, or wider or taller to fill the rectangle when what would be left beside it is too thin
// for any note (`thin`: [width, height]), and the rectangle ends on a note rather than at the edge of the bin
// (`end`: [right, bottom]). Null when it does not fit.
const fitSize = (item, f, thin, end) => {
  let w = Math.min(item.w, f.w - SPACING)

  if (f.x + f.w < end[0] && f.w - SPACING - w < thin[0] && f.w - SPACING <= item.maxW) {
    w = f.w - SPACING
  }

  const minH = minHeight(item, w)

  if (minH === undefined || minH + SPACING > f.h) {
    return null
  }

  let h = Math.min(Math.max(item.h, minH), f.h - SPACING)

  if (f.y + f.h < end[1] && f.h - SPACING - h < thin[1] && f.h - SPACING <= item.maxH) {
    h = f.h - SPACING
  }

  return { w, h }
}

// Pack `notes` in this order. A note goes into the first layer with room for it; a new layer is opened when
// none has; a note that still finds no room goes to the top-left corner, over the others, and counts as one
// more layer. Returns { placed: [{ item, x, y, w, h }], layers, envelope, mass }: the layer count, the staircase
// area and the notes' area weighted by their centre x. Returns null as soon as `giveUp(count, layers, envelope, mass)`
// is true after the first `count` notes are placed.
const pack = (notes, width, height, placement, giveUp, thin) => {
  const end = [width + SPACING, height + SPACING]
  const layers = []
  const box = { w: 0, h: 0 }
  const placed = []
  let steps = []
  let mass = 0
  let stacked = 0

  const addLayer = () => {
    const offset = layers.length * LAYER_OFFSET
    layers.push([{ x: SPACING + offset, y: SPACING + offset, w: width - offset, h: height - offset }])
  }

  const findSpot = (layer, item) => {
    let spot = null

    for (const f of layers[layer]) {
      const size = fitSize(item, f, thin, end)

      if (!size) {
        continue
      }

      const rank = placement(f.x, f.y, size.w + SPACING, size.h + SPACING, box, width + SPACING, height + SPACING)

      if (!spot || compareKeys(rank, spot.rank) < 0) {
        spot = { layer, x: f.x, y: f.y, rank, ...size }
      }
    }

    return spot
  }

  addLayer()

  for (const item of notes) {
    let spot = null

    for (let layer = 0; layer < layers.length && !spot; layer++) {
      spot = findSpot(layer, item)
    }

    const offset = layers.length * LAYER_OFFSET

    if (!spot && fitSize(item, { x: SPACING, y: SPACING, w: width - offset, h: height - offset }, thin, end)) {
      addLayer()
      spot = findSpot(layers.length - 1, item)
    }

    if (!spot) {
      spot = { layer: 0, x: SPACING, y: SPACING, w: item.w, h: item.h }
      stacked++
    }

    const w = spot.w + SPACING
    const h = spot.h + SPACING
    layers[spot.layer] = splitFree(layers[spot.layer], { x: spot.x, y: spot.y, w, h })

    if (spot.layer === 0) {
      box.w = Math.max(box.w, spot.x + w)
      box.h = Math.max(box.h, spot.y + h)
    }

    placed.push({ item, x: spot.x, y: spot.y, w: spot.w, h: spot.h })
    steps = addCorner(steps, spot.x + w, spot.y + h)
    mass += w * h * (spot.x + spot.w / 2)

    if (giveUp(placed.length, layers.length + stacked, stepsArea(steps), mass)) {
      return null
    }
  }

  return { placed, layers: layers.length + stacked, envelope: stepsArea(steps), mass }
}

// The areas sort packs into: every width share with every height cut, as long as the area still holds every
// note at its smallest. The full area always comes first.
const sortAreas = (notes, width, height) => {
  const widest = Math.max(...notes.map((item) => item.widths.at(-1).w))
  const tallest = Math.max(...notes.map((item) => item.widths[0].minH))
  const areas = []

  for (const cut of SORT_HEIGHT_CUTS) {
    for (const share of SORT_WIDTHS) {
      const area = { width: Math.round(width * share), height: height - cut }

      if ((!cut && share === 1) || (area.width >= widest && area.height >= tallest)) {
        areas.push(area)
      }
    }
  }

  return areas
}

// The orders sort tries: the fixed ones, then seeded random ones (bigger or taller notes still tend to go
// first). Orders that only swap notes of the same size give the same layout: only the first is kept.
const sortOrders = (notes, tries) => {
  const orders = ORDERS.map((order) => notes.slice().sort(order))
  const random = seededRandom(SORT_SEED)

  for (let i = 0; i < tries; i++) {
    const size = i % 2 ? (note) => note.h : (note) => note.w * note.h
    const weights = new Map(notes.map((note) => [note, size(note) * (0.5 + random())]))
    orders.push(notes.slice().sort((a, b) => weights.get(b) - weights.get(a)))
  }

  const seen = new Set()

  return orders.filter((order) => {
    const sizes = order.map((item) => item.shape).join()
    return !seen.has(sizes) && seen.add(sizes)
  })
}

// Grow notes over the holes around them. A note grows (up to its maxW / maxH) on one side when that closes the
// gap there: to the next note, to the top or left margin, or to the edge of the staircase up-left of all the
// notes. So a hole is filled, not just narrowed. Growing inside the staircase never changes it.
const fillHoles = (placed) => {
  // Each axis: [position, size, cross position, cross size, the most a note may grow to].
  const axes = [
    ['x', 'w', 'y', 'h', 'maxW'],
    ['y', 'h', 'x', 'w', 'maxH'],
  ]

  // The other notes that face `p` along an axis: they share some of its cross range, gaps included.
  const facing = (p, [, , y, h]) =>
    placed.filter((q) => q !== p && q[y] < p[y] + p[h] + SPACING && q[y] + q[h] + SPACING > p[y])

  // Grow `p` towards the end of the axis, to the first note in its way, within the staircase.
  const growForward = (p, [x, w, y, h, max]) => {
    let end = -Infinity

    for (const q of placed) {
      if (q[y] + q[h] >= p[y] + p[h]) {
        end = Math.max(end, q[x] + q[w] + SPACING)
      }
    }

    for (const q of facing(p, [x, w, y, h])) {
      if (q[x] >= p[x] + p[w] + SPACING) {
        end = Math.min(end, q[x])
      }
    }

    const size = end - SPACING - p[x]

    if (size > p[w] && size <= p.item[max]) {
      p[w] = size
      return true
    }

    return false
  }

  // Grow `p` back towards the margin, to the first note in its way.
  const growBack = (p, [x, w, y, h, max]) => {
    let start = SPACING

    for (const q of facing(p, [x, w, y, h])) {
      if (q[x] + q[w] + SPACING <= p[x]) {
        start = Math.max(start, q[x] + q[w] + SPACING)
      }
    }

    const size = p[x] + p[w] - start

    if (size > p[w] && size <= p.item[max]) {
      p[x] = start
      p[w] = size
      return true
    }

    return false
  }

  let grown = true

  while (grown) {
    grown = false

    for (const p of placed) {
      for (const axis of axes) {
        grown = growForward(p, axis) || growBack(p, axis) || grown
      }
    }
  }
}

// The area of the holes left once the notes have grown over the ones they can fill: the staircase less the notes
// (with their gaps) and the top and left margins.
const holesLeft = (layout) => {
  fillHoles(layout.placed)

  let right = 0
  let bottom = 0
  let notes = 0

  for (const { x, y, w, h } of layout.placed) {
    right = Math.max(right, x + w + SPACING)
    bottom = Math.max(bottom, y + h + SPACING)
    notes += (w + SPACING) * (h + SPACING)
  }

  return layout.envelope - notes - SPACING * (right + bottom - SPACING)
}

// Try every placement rule with every order in every area, and keep the layout with the fewest layers, then
// the lowest cost: the envelope (holes up-left of the notes) plus LEFT_PULL times the pull to the left, plus
// HOLE_WEIGHT times the holes that resizing the notes cannot fill. The notes come back resized to fill the others.
const layoutNotes = (notes, width, height) => {
  const areas = sortAreas(notes, width, height)
  const packsPerOrder = areas.length * PLACEMENTS.length
  const tries = Math.floor(SORT_BUDGET / (notes.length * packsPerOrder)) - ORDERS.length
  const orders = sortOrders(notes, Math.max(1, Math.min(SORT_TRIES, tries)))
  const cost = (envelope, mass) => envelope + (LEFT_PULL * mass) / width

  // The cost only grows as notes are added: the envelope never shrinks (and when the best layout has a single
  // layer, any layout that can still beat it has one too, where no notes overlap, so its envelope holds at least
  // all their area), and every note left adds at least its weight at the leftmost possible x. So a layout is
  // dropped once this lower bound reaches the best cost: the result is the same, with much less packing.
  // At its smallest, a note takes `leastArea` and weighs `leastMass` at the left margin.
  const smallest = (item, measure) => Math.min(...item.widths.map(({ w, minH }) => measure(w, minH)))
  const leastArea = (item) => smallest(item, (w, h) => (w + SPACING) * (h + SPACING))
  const leastMass = (item) => smallest(item, (w, h) => (w + SPACING) * (h + SPACING) * (SPACING + w / 2))
  const totalArea = notes.reduce((sum, item) => sum + leastArea(item), 0)

  // Space left beside a note is too thin for any note below the narrowest width or least height plus the gap.
  const thin = [
    Math.min(...notes.map((item) => item.widths.at(-1).w)) + SPACING,
    Math.min(...notes.map((item) => item.widths[0].minH)) + SPACING,
  ]
  const leastMassLeft = orders.map((order) =>
    order.reduceRight((least, item) => [least[0] + leastMass(item), ...least], [0]),
  )

  let best = null

  for (const area of areas) {
    for (const [index, order] of orders.entries()) {
      const giveUp = (count, layers, envelope, mass) => {
        if (!best || layers < best.layers) {
          return false
        }

        const leastEnvelope = best.layers === 1 ? Math.max(envelope, totalArea) : envelope
        return layers > best.layers || cost(leastEnvelope, mass + leastMassLeft[index][count]) >= best.cost
      }

      for (const placement of PLACEMENTS) {
        const layout = pack(order, area.width, area.height, placement, giveUp, thin)

        if (!layout) {
          continue
        }

        let total = cost(layout.envelope, layout.mass)

        if (layout.layers === 1) {
          total += HOLE_WEIGHT * holesLeft(layout)
        }

        if (!best || layout.layers < best.layers || total < best.cost) {
          best = { ...layout, cost: total }
        }
      }
    }
  }

  return best.placed
}

// Blank space at either end of a note: whitespace, line breaks and empty lines (elements with no text and no
// image or other media).
const BLANK_TEXT = /^[\s\u00a0\u200b]*$/
const MEDIA = 'img,video,audio,iframe,canvas,svg,hr,input'

const isBlank = (node) =>
  node.nodeName === 'BR' ||
  node.nodeType === Node.COMMENT_NODE ||
  (node.nodeType === Node.TEXT_NODE && BLANK_TEXT.test(node.data)) ||
  (node.nodeType === Node.ELEMENT_NODE &&
    BLANK_TEXT.test(node.textContent) &&
    !node.matches(MEDIA) &&
    !node.querySelector(MEDIA))

// Remove the blank space at one end of `parent` ('firstChild' or 'lastChild'), down into the element at that end.
const trimEnd = (parent, end) => {
  while (parent[end] && isBlank(parent[end])) {
    parent[end].remove()
  }

  const node = parent[end]

  if (node?.nodeType === Node.TEXT_NODE) {
    node.data = end === 'firstChild' ? node.data.replace(/^[\s\u00a0]+/, '') : node.data.replace(/[\s\u00a0]+$/, '')
  } else if (node?.nodeType === Node.ELEMENT_NODE && !node.matches(MEDIA)) {
    trimEnd(node, end)
  }
}

// A note's text without blank space at its start and end.
const trimMessage = (msg) => {
  const box = document.createElement('template')
  box.content.append(sanitize(msg))
  trimEnd(box.content, 'firstChild')
  trimEnd(box.content, 'lastChild')
  return box.innerHTML
}

// The sizes sort may give a note, around the size the user gave it (`baseW` x `baseH`, kept while sort has
// resized it). First the note gets just tall enough to show all its text, taller or shorter (up to `tallest`):
// that is its own height from then on. `widths` lists its own width and the narrower ones, widest first, each
// with its least height, the one that shows all its text without a scrollbar, measured in `editor` (the note's
// editor, or a hidden copy of it) at `height: auto`. A width that would need a scrollbar is left out.
const noteSizes = (note, editor, tallest) => {
  const w = note.baseW ?? note.w
  let h = note.baseH ?? note.h

  editor.style.height = 'auto'

  const textHeight = (width) => {
    editor.style.width = `${width}px`
    return editor.offsetHeight + CONTROLS_H
  }

  const fit = textHeight(w)

  // An editor with no layout (not displayed) measures 0: the note keeps its height.
  if (fit > CONTROLS_H) {
    h = Math.max(MIN_H, Math.min(fit, tallest))
  }

  const leastW = Math.min(w, Math.max(MIN_W, Math.ceil(w * (1 - SIZE_FLEX_W))))
  const leastH = Math.min(h, Math.max(MIN_H, Math.ceil(h * (1 - SIZE_FLEX_H))))
  const maxW = Math.max(w, Math.floor(w * (1 + SIZE_FLEX_W)))
  const maxH = Math.max(h, Math.floor(h * (1 + SIZE_FLEX_H)))
  const widths = []

  for (const share of WIDTH_STEPS) {
    const width = Math.max(leastW, Math.round(w * share))

    if (widths.some((option) => option.w === width)) {
      continue
    }

    const content = Math.max(leastH, textHeight(width))

    if (width === w) {
      // Taller than `tallest`, the text still scrolls: the note keeps at least its height.
      widths.push({ w: width, minH: Math.min(h, content) })
    } else if (content <= maxH && editor.scrollWidth <= editor.clientWidth) {
      widths.push({ w: width, minH: content })
    }
  }

  return { note, w, h, maxW, maxH, widths, shape: `${w}x${h}:${widths.map((o) => `${o.w}/${o.minH}`)}` }
}

// Pack the current workspace's notes into the top-left corner of the screen, leaning left, with no holes left
// that resizing them a little can fill. First, blank space at the start and end of each note is trimmed, and each
// note gets just tall enough to show all its text, without a scrollbar or blank space below it.
noter.sort = (screenWidth, screenHeight) => {
  const workspace = currentWorkspace()
  const notes = noter.notes.filter((note) => note.workspace === workspace)

  if (!notes.length) {
    return
  }

  screenWidth ||= holder.w_w - 50
  screenHeight ||= holder.w_h

  // The text is measured in the notes' own editors, where images are already loaded: render() rebuilds them
  // after sort. A note not on the page is measured in a hidden copy.
  const probe = noter.createElement({ id: 'probe', msg: '', w: MIN_W, h: MIN_H })
  probe.style.visibility = 'hidden'
  window.note_box.appendChild(probe)

  const items = notes.map((note) => {
    const msg = trimMessage(note.msg)
    let editor = noteElement(note.id)?.querySelector('.note-editor')

    if (editor && msg !== note.msg) {
      trimEnd(editor, 'firstChild')
      trimEnd(editor, 'lastChild')
    }

    note.msg = msg

    if (!editor) {
      editor = probe.querySelector('.note-editor')
      editor.replaceChildren(sanitize(msg))
      noter.handleHashtag(probe)
    }

    return noteSizes(note, editor, holder.w_h - 2 * SPACING)
  })

  probe.remove()

  for (const { item, x, y, w, h } of layoutNotes(items, screenWidth, screenHeight)) {
    const { note } = item
    note.x = x
    note.y = y
    note.w = w
    note.h = h
    touch(note)

    if (w === item.w && h === item.h) {
      delete note.baseW
      delete note.baseH
    } else {
      note.baseW = item.w
      note.baseH = item.h
    }
  }

  noter.render()
  noter.save()

  logger.debug('noter: Sorted notes using MaxRects packing, pulled left, resized to fill the holes')
}

/**
 * Boot
 * ====
 */

// Drag a note by its top bar; resize it from the bottom-right corner of its editor.
const bootDrag = () => {
  const state = {
    resize: false,
    move: false,
    deltaX: 0,
    deltaY: 0,
  }

  window.note_box.addEventListener('mousedown', (event) => {
    // Right button
    if (event.which === 3) {
      return
    }

    const { target, clientX, clientY } = event
    const editorId = target.getAttribute('note-editor-id')
    const moveId = target.getAttribute('note-move-id')

    if (editorId !== null) {
      const note = findNote(editorId)

      if (note && note.x + note.w - clientX < RESIZE_HANDLE && note.y + note.h - clientY < RESIZE_HANDLE) {
        state.resize = editorId
      }
    }

    const note = moveId !== null && findNote(moveId)

    if (note) {
      document.body.style.userSelect = 'none'
      state.deltaX = clientX - note.x
      state.deltaY = clientY - note.y
      state.move = moveId
    }
  })

  window.addEventListener('mousemove', (event) => {
    if (state.move === false) {
      return
    }

    event.preventDefault()

    noter.call.move.execute(() => {
      const dom = noteElement(state.move)

      if (dom) {
        const x = Math.min(holder.w_w - 20, Math.max(event.clientX - state.deltaX, 0))
        const y = Math.min(holder.w_h - 20, Math.max(event.clientY - state.deltaY, 0))
        dom.style.transform = `translate(${x}px, ${y}px)`
      }
    })
  })

  window.addEventListener('mouseup', (event) => {
    document.body.style.userSelect = ''

    if (state.move !== false) {
      const note = findNote(state.move)

      if (note) {
        note.x = Math.max(0, Math.min(holder.w_w, event.clientX - state.deltaX))
        note.y = Math.max(0, Math.min(holder.w_h, event.clientY - state.deltaY))
        touch(note)
      }

      state.move = false
      noter.save()
    } else if (state.resize !== false) {
      const note = findNote(state.resize)

      if (note) {
        const dom = noteElement(state.resize)
        note.w = dom.offsetWidth
        note.h = dom.offsetHeight
        touch(note)
        // The user's own size now: sort resizes around it.
        delete note.baseW
        delete note.baseH
      }

      state.resize = false
      noter.save()
    }
  })
}

// Show `workspace` in this tab, and make it the one new tabs open on.
noter.switchWorkspace = async (workspace) => {
  noter.workspace = workspace
  storage.workspace = workspace

  noter.save()

  // A workspace not loaded yet (the trash, or one the background load has not reached) is read first.
  try {
    await noter.loadWorkspace(workspace)
  } catch (error) {
    logger.error(`Workspace ${workspace} could not be read`, error)
  }

  await ensureImagesSoon(inWorkspace(workspace))

  // Unless switched again meanwhile.
  if (currentWorkspace() === workspace) {
    noter.render()
  }
}

// How long a revealed note flashes (see .note-flash).
const FLASH_MS = 1200

// Show a note: switch to its workspace if it is not the one shown, flash it, and put the caret at the end of its
// text. Resolves false, doing nothing, for a note no longer in memory or in the trash.
noter.reveal = async (id) => {
  const note = findNote(id)

  if (!note || note.workspace === TRASH) {
    return false
  }

  if (note.workspace !== currentWorkspace()) {
    await noter.switchWorkspace(note.workspace)
  }

  const dom = noteElement(note.id)
  const editor = dom?.querySelector('.note-editor')

  if (!editor) {
    return false
  }

  dom.classList.remove('note-flash')
  dom.classList.add('note-flash')
  const stop = () => dom.classList.remove('note-flash')
  dom.addEventListener('animationend', stop, { once: true })
  setTimeout(stop, FLASH_MS)

  editor.focus()
  const range = document.createRange()
  range.selectNodeContents(editor)
  range.collapse(false)
  const selection = window.getSelection()
  selection.removeAllRanges()
  selection.addRange(range)

  return true
}

// How many notes are in the trash: memory for the notes it holds, the index for the others.
noter.trashCount = () => {
  const ids = new Set(noteIndex.ids((entry) => entry.w === TRASH))

  for (const note of noter.notes) {
    const id = String(note.id)
    note.workspace === TRASH ? ids.add(id) : ids.delete(id)
  }

  return ids.size
}

noter.boot = () => {
  event.on('note_remove', (id) => noter.remove(id))

  event.on('note_mark', (mark) => {
    const [id, status] = mark.split(',')
    noter.mark(id, status)
  })

  bootDrag()

  window.note_box.addEventListener('keyup', noter.handleOnChange)
  window.note_box.addEventListener('paste', noter.handlePaste)

  window.note_box.addEventListener('click', ({ target }) => {
    if (target.tagName === 'IMG') {
      const img = document.createElement('img')
      img.src = target.src
      img.style.maxWidth = 'calc(100vw - 50px)'
      modal.show(img)
    }
  })

  // Another tab changed notes. The changes are kept until the throttled handler runs, so none is dropped.
  const incoming = new Map()

  // Applied to memory and rendered in one go (images attach once read, see renderNow). An inline image (from a tab
  // that could not store it) is shown and kept as is: the images migration (boot, background) stores it, so memory
  // never references an image storage does not.
  const applyIncoming = () => {
    const changes = [...incoming]
    let changed = false

    incoming.clear()

    for (const [id, newValue] of changes) {
      const index = findIndex(id)
      const local = noter.notes[index]

      if (!newValue) {
        // Only a note this tab has written or read: the echo of a replaceAll must not remove the new notes.
        if (local && noter.saved.has(id)) {
          noter.notes.splice(index, 1)
          noter.saved.delete(id)
          changed = true
        }
      } else if (!local) {
        // A note of a workspace not loaded here is read with it.
        if (accepts(newValue.workspace)) {
          noter.notes.push(newValue)
          noter.saved.set(id, newValue.updatedAt)
          changed = true
        }
      } else if (newValue.updatedAt > local.updatedAt) {
        if (accepts(newValue.workspace)) {
          noter.notes[index] = newValue
          noter.saved.set(id, newValue.updatedAt)
        } else {
          // Moved to a workspace not loaded here: it leaves memory, never storage (it is not in `deleted`).
          noter.notes.splice(index, 1)
          noter.saved.delete(id)
        }

        changed = true
      }
    }

    if (changed) {
      renderNow()
    }
  }

  const onChanged = (change, namespace) => {
    if (namespace !== 'local') {
      return
    }

    for (const [key, { newValue }] of Object.entries(change)) {
      if (key.startsWith(NOTE_PREFIX)) {
        const id = key.slice(NOTE_PREFIX.length)
        incoming.set(id, newValue)

        if (reads) {
          changedDuringRead.set(id, newValue)
        }
      }
    }

    if (incoming.size) {
      noter.call.sync.execute(() => {
        try {
          applyIncoming()
        } catch (error) {
          logger.error('Notes from another tab failed', error)
        }
      })
    }
  }

  chrome.storage.onChanged.addListener(onChanged)

  noter.workspace = preload().workspace

  // The boot read is tracked from here (see track).
  const fetching = noter.fetch()

  // The changes made between the start of the boot read and the listener above (see core/preload.js), taken as if
  // they had just arrived. All of this runs in one go, so no change is missed or taken twice.
  for (const change of preload().takeChanges()) {
    onChanged(change, 'local')
  }

  fetching
    .then(async () => {
      util.idle(() => background())
      noter.clearTrash()
      setTimeout(noter.gcImages, GC_DELAY)
      await noter.push()
      await noter.pull()
    })
    .catch((error) => logger.error('Noter boot failed', error))
}

export default noter
