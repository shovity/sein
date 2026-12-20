// Images in notes: Blobs in the `images` store of the `sein` database (see db.js), keyed by the SHA-256 hex of their
// content, stored as `{ blob, at }` with `at` the time last stored.
import db from './db'

// An image stored again within this long keeps its `at`, so a paste does not rewrite it every time.
const REFRESH_AFTER = 864e5 / 2

const run = (mode, work) => db.run('images', mode, work)

const hashOf = async (blob) => {
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

const images = {
  // Store `blob`; resolves with its hash once the transaction completes. An image already stored keeps its blob, and
  // its `at` is refreshed (unless recent): the orphan cleanup spares images younger than a day, so one that is being
  // referenced again, here or in another tab, is not deleted before its note is written.
  async put(blob) {
    const hash = await hashOf(blob)

    await run('readwrite', (store) => {
      const request = store.get(hash)

      request.onsuccess = () => {
        const now = Date.now()
        const stored = request.result

        if (!stored) {
          store.put({ blob, at: now }, hash)
        } else if (!(stored.at >= now - REFRESH_AFTER)) {
          store.put({ ...stored, at: now }, hash)
        }
      }

      return [request]
    })

    return hash
  },

  // The stored Blob of each of `hashes` that is in the store.
  async getMany(hashes) {
    const found = new Map()

    if (!hashes.length) {
      return found
    }

    const requests = await run('readonly', (store) => hashes.map((hash) => store.get(hash)))

    requests.forEach((request, i) => {
      if (request.result?.blob) {
        found.set(hashes[i], request.result.blob)
      }
    })

    return found
  },

  async all() {
    const [keys, values] = await run('readonly', (store) => [store.getAllKeys(), store.getAll()])
    return new Map(keys.result.map((key, i) => [key, values.result[i]]))
  },

  // Delete each of `hashes` still stored before `before`: each record is read again in the deleting transaction, so
  // one stored again meanwhile (its `at` refreshed, here or in another tab) stays.
  async removeStale(hashes, before) {
    if (hashes.length) {
      await run('readwrite', (store) =>
        hashes.map((hash) => {
          const request = store.get(hash)

          request.onsuccess = () => {
            if (request.result && !(request.result.at >= before)) {
              store.delete(hash)
            }
          }

          return request
        }),
      )
    }
  },

  // Delete every image but `keep` (a Set of hashes), in one transaction.
  async retain(keep) {
    await run('readwrite', (store) => {
      const request = store.getAllKeys()

      request.onsuccess = () => {
        for (const hash of request.result) {
          if (!keep.has(hash)) {
            store.delete(hash)
          }
        }
      }

      return [request]
    })
  },
}

export default images
