import storage from './storage'
import media from './media'
import images from './images'
import noteIndex from './noteIndex'
import util from './util'

const TRASH = -1

// The reads boot needs, started as early as possible and shared by every consumer. Memoized on window.sein_boot, so
// the head script (boot.js) and index.js run it only once.
// - `local`: from chrome.storage.local, the wallpaper metadata and the notes the index (noteIndex.js) lists in the
//   current `workspace` (`notes`: id -> index entry). Without an index (`full`), everything: boot rebuilds the index.
// - `images`: hash -> Blob of the images the index lists for those notes, read in parallel (empty when `full`).
// - `media`: when the wallpaper picked from the localStorage cache is a user slot, its media from IndexedDB.
// - `takeChanges()`: the chrome.storage changes made since the read started (other tabs writing notes), kept until the
//   noter listens itself. It returns them and stops keeping them.
const create = () => {
  util.mark('sein:start')

  // Registered before the read starts: a note another tab writes meanwhile is in neither the read nor the noter's own
  // listener, which comes much later (index.js).
  const changes = []
  const keep = (change, namespace) => {
    if (namespace === 'local') {
      changes.push(change)
    }
  }

  chrome.storage.onChanged.addListener(keep)

  const cache = storage.wallpapers
  const usable = Array.isArray(cache) && cache.length > 0 && cache.every((w) => w.slot !== undefined)
  const pick = usable ? cache[Math.floor(Math.random() * cache.length)] : undefined

  // A tab never opens on the trash.
  const workspace = storage.workspace === TRASH ? 0 : +storage.workspace || 0
  const full = !noteIndex.has()
  const notes = full ? null : new Map([...noteIndex.entries()].filter(([, entry]) => entry.w === workspace))
  const ids = full ? [] : [...notes.keys()]
  const refs = [...new Set(ids.flatMap((id) => notes.get(id).img ?? []))]

  return {
    cache,
    pick,
    workspace,
    full,
    notes,
    local: chrome.storage.local.get(full ? null : ['wallpapers', ...ids.map((id) => `note_${id}`)]),
    // A failed read is retried by the noter, which reports it.
    images: images.getMany(refs).catch(() => new Map()),
    media: pick?.media ? media.get(pick.slot) : null,
    takeChanges() {
      chrome.storage.onChanged.removeListener(keep)
      return changes.splice(0)
    },
  }
}

export default () => (window.sein_boot ??= create())
