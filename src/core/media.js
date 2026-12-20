// Wallpaper images and videos: Blobs in the `media` store of the `sein` database (see db.js), keyed by slot number.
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

  async all() {
    const [keys, values] = await run('readonly', (store) => [store.getAllKeys(), store.getAll()])
    return new Map(keys.result.map((key, i) => [key, values.result[i]]))
  },

  async clear() {
    await run('readwrite', (store) => [store.clear()])
  },
}

export default media
