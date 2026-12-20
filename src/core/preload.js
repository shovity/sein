import storage from './storage'
import media from './media'
import util from './util'

// The reads boot needs, started as early as possible and shared by every consumer: chrome.storage.local (once, in
// full) and, when the wallpaper picked from the localStorage cache is a user slot, its media from IndexedDB.
// Memoized on window.sein_boot, so the head script (boot.js) and index.js run it only once.
const create = () => {
  util.mark('sein:start')

  const cache = storage.wallpapers
  const usable = Array.isArray(cache) && cache.length > 0 && cache.every((w) => w.slot !== undefined)
  const pick = usable ? cache[Math.floor(Math.random() * cache.length)] : undefined

  return {
    cache,
    pick,
    local: chrome.storage.local.get(null),
    media: pick?.media ? media.get(pick.slot) : null,
  }
}

export default () => (window.sein_boot ??= create())
