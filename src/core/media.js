// Wallpaper images and videos: Blobs in the `media` store of the `sein` database (see db.js), keyed by slot number.
// A value is `{ image, video, rev? }`: `rev` is the stamp of the upload that wrote it (the same as in its metadata).
import db from './db'

const run = (mode, work) => db.run('media', mode, work)

const media = {
  async get(slot) {
    const [request] = await run('readonly', (store) => [store.get(slot)])
    return request.result
  },

  async put(slot, value) {
    await run('readwrite', (store) => [store.put(value, slot)])
  },

  // Read the slot and write `decide(current)` in place of it, in one transaction, so nothing written in between is
  // overwritten. `decide` returns undefined to leave the slot as it is. Resolves with whether it wrote.
  async update(slot, decide) {
    let written = false

    await run('readwrite', (store) => {
      const request = store.get(slot)

      request.onsuccess = () => {
        const value = decide(request.result)

        if (value !== undefined) {
          store.put(value, slot)
          written = true
        }
      }

      return [request]
    })

    return written
  },

  // Replace everything with `entries` ([slot, value] pairs), in one transaction: all of it is written, or nothing.
  async replace(entries) {
    await run('readwrite', (store) => [store.clear(), ...entries.map(([slot, value]) => store.put(value, slot))])
  },

  async all() {
    const [keys, values] = await run('readonly', (store) => [store.getAllKeys(), store.getAll()])
    return new Map(keys.result.map((key, i) => [key, values.result[i]]))
  },
}

export default media
