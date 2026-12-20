// Wallpaper images and videos: Blobs in IndexedDB, `sein` database, `media` store, keyed by slot number.
// The database opens on the first call, so a boot that never needs media never touches IndexedDB.
const DB_NAME = 'sein'
const STORE = 'media'

let opening = null

const open = () => {
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1)

    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) {
        request.result.createObjectStore(STORE)
      }
    }

    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })

  // A failed open is retried by the next call.
  opening.catch(() => {
    opening = null
  })

  return opening
}

// Run `work(store)` in one transaction; resolve with `result()` once the transaction completes.
const run = async (mode, work) => {
  const db = await open()

  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode)
    const requests = work(tx.objectStore(STORE))

    tx.oncomplete = () => resolve(requests)
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error)
  })
}

const media = {
  async get(slot) {
    const [request] = await run('readonly', (store) => [store.get(slot)])
    return request.result
  },

  async put(slot, value) {
    await run('readwrite', (store) => [store.put(value, slot)])
  },

  async all() {
    const [keys, values] = await run('readonly', (store) => [store.getAllKeys(), store.getAll()])
    return new Map(keys.result.map((key, i) => [key, values.result[i]]))
  },

  async clear() {
    await run('readwrite', (store) => [store.clear()])
  },
}

export default media
