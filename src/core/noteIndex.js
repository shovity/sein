// Index of the notes in chrome.storage.local, kept in localStorage so that boot finds the notes of a workspace
// synchronously: one key `i:<id>` per note (so two tabs never overwrite each other's entries), valued
// `{ w: workspace, u: updatedAt, img?: image hashes, r?: removeAt (trash only) }`.
// It is a cache: the stored notes are the truth. An entry is written only once its note's write has resolved, and
// fixed whenever its note is read.
import { imageRefs } from './noteHtml'
import logger from './logger'

const PREFIX = 'i:'
const TRASH = -1

const parse = (raw) => {
  try {
    const entry = JSON.parse(raw)
    return entry && typeof entry === 'object' && typeof entry.w === 'number' ? entry : null
  } catch {
    return null
  }
}

const entryOf = (note) => {
  const img = imageRefs(note.msg)

  return {
    w: note.workspace,
    u: note.updatedAt,
    ...(img.length ? { img } : {}),
    ...(note.workspace === TRASH && note.removeAt !== undefined ? { r: note.removeAt } : {}),
  }
}

const indexKeys = () => Object.keys(window.localStorage).filter((key) => key.startsWith(PREFIX))

const noteIndex = {
  has: () => indexKeys().length > 0,

  // id -> entry. An entry that does not parse is left out: its note is then unindexed and gets indexed again.
  entries() {
    const entries = new Map()

    for (const key of indexKeys()) {
      const entry = parse(window.localStorage[key])

      if (entry) {
        entries.set(key.slice(PREFIX.length), entry)
      }
    }

    return entries
  },

  ids: (filter) => [...noteIndex.entries()].filter(([id, entry]) => filter(entry, id)).map(([id]) => id),

  get: (id) => parse(window.localStorage[PREFIX + id]),

  set(note) {
    const raw = JSON.stringify(entryOf(note))
    const key = PREFIX + note.id

    try {
      if (window.localStorage[key] !== raw) {
        window.localStorage[key] = raw
      }
    } catch (error) {
      // Out of quota: the old entry, now wrong, goes. The note is then unindexed, which the background check reads and
      // indexes again.
      logger.warning('Notes index write failed', error)

      try {
        window.localStorage.removeItem(key)
      } catch {
        // Nothing more to do: the next read of the note fixes its entry.
      }
    }
  },

  remove(id) {
    window.localStorage.removeItem(PREFIX + id)
  },

  clear() {
    for (const key of indexKeys()) {
      window.localStorage.removeItem(key)
    }
  },
}

export default noteIndex
