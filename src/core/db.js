// The `sein` IndexedDB database: `media` (wallpaper images and videos, by slot) and `images` (images in notes, by
// SHA-256 hash). Version 1 had only `media`: the upgrade adds whatever store is missing and keeps the others.
// The database opens on the first call, so a boot that never needs it never touches IndexedDB.
const DB_NAME = 'sein'
const VERSION = 2
const STORES = ['media', 'images']

let opening = null

const open = () => {
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, VERSION)

    request.onupgradeneeded = () => {
      for (const store of STORES) {
        if (!request.result.objectStoreNames.contains(store)) {
          request.result.createObjectStore(store)
        }
      }
    }

    request.onsuccess = () => {
      const db = request.result

      // Let a newer version open: this tab opens it again on its next call.
      db.onversionchange = () => {
        db.close()
        opening = null
      }

      resolve(db)
    }

    request.onerror = () => reject(request.error)
  })

  // A failed open is retried by the next call.
  opening.catch(() => {
    opening = null
  })

  return opening
}

// Run `work(store)` in one transaction on `name`; resolve with what it returns (its requests) once the transaction
// completes. `work` must make at least one request: a transaction with none never completes.
const run = async (name, mode, work) => {
  const db = await open()

  return new Promise((resolve, reject) => {
    const tx = db.transaction(name, mode)
    const requests = work(tx.objectStore(name))

    tx.oncomplete = () => resolve(requests)
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error)
  })
}

export default { run }
