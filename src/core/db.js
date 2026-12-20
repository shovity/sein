// The `sein` IndexedDB database: `media` (wallpaper images and videos, by slot) and `images` (images in notes, by
// SHA-256 hash). Version 1 had only `media`: the upgrade adds whatever store is missing and keeps the others.
// The database opens on the first call, so a boot that never needs it never touches IndexedDB.
import logger from './logger'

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

    let settled = false

    request.onsuccess = () => {
      const db = request.result

      // Opened after it was given up on (see onblocked): the next call opens it again.
      if (settled) {
        db.close()
        return
      }

      settled = true

      // Let a newer version open: this tab opens it again on its next call.
      db.onversionchange = () => {
        db.close()
        opening = null
      }

      resolve(db)
    }

    request.onerror = () => {
      settled = true
      reject(request.error)
    }

    // An older version is still open somewhere and does not close: fail now rather than wait for it.
    request.onblocked = () => {
      settled = true
      logger.warning('IndexedDB open blocked by another connection')
      reject(new Error('IndexedDB open blocked'))
    }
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
