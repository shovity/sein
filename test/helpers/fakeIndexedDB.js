/**
 * In-memory stand-in for the parts of indexedDB the app uses.
 * Values are stored by reference (Blobs are not cloned) and every callback fires through queueMicrotask,
 * so the fake timers' flush() drives it.
 *
 * `seed` is `{ [dbName]: { [store]: Map<key, value> } }`; a seeded database counts as version 1
 * unless `versions` (`{ [dbName]: number }`) says otherwise.
 */
// Opt-in: real IndexedDB structured-clones on read, so a Blob read twice is two objects. By default Blobs are kept
// by reference.
export const cloneReads = { on: false }

const copyOf = (value) =>
  cloneReads.on && value && typeof value.image?.size === 'number'
    ? {
        ...value,
        image: new window.Blob([value.image], { type: value.image.type }),
        video: value.video && new window.Blob([value.video], { type: value.video.type }),
      }
    : value

export const createFakeIndexedDB = (seed = {}, seedVersions = {}) => {
  const stores = {}
  const versions = {}

  for (const [name, dbStores] of Object.entries(seed)) {
    stores[name] = { ...dbStores }
    versions[name] = seedVersions[name] ?? 1
  }

  const createTransaction = (dbStores, names) => {
    const tx = { oncomplete: null, onerror: null, onabort: null }
    let pending = 0

    // A transaction completes once its requests have settled and nothing queued a new one.
    const track = (value) => {
      const request = { result: undefined, readyState: 'pending', onsuccess: null, onerror: null }
      pending++

      queueMicrotask(() => {
        request.readyState = 'done'
        request.result = value
        request.onsuccess?.({ target: request })

        queueMicrotask(() => {
          if (--pending === 0) {
            tx.oncomplete?.({ target: tx })
          }
        })
      })

      return request
    }

    // Mutations apply synchronously, like a transaction's request queue; only the result arrives async.
    tx.objectStore = (name) => {
      if (!names.includes(name) || !dbStores[name]) {
        throw new Error(`fakeIndexedDB: no object store ${name}`)
      }

      const map = dbStores[name]

      return {
        get: (key) => track(copyOf(map.get(key))),
        getAll: () => track([...map.values()]),
        getAllKeys: () => track([...map.keys()]),
        put(value, key) {
          map.set(key, value)
          return track(key)
        },
        delete(key) {
          map.delete(key)
          return track(undefined)
        },
        clear() {
          map.clear()
          return track(undefined)
        },
      }
    }

    return tx
  }

  // Every connection opened, in order (see closeAbnormally).
  const connections = []

  // Like a real connection, a closed one throws InvalidStateError on transaction().
  const createDb = (name) => {
    const db = {
      name,
      closed: false,
      onclose: null,
      objectStoreNames: { contains: (store) => store in stores[name] },
      createObjectStore(store) {
        stores[name][store] = new Map()
      },
      transaction(storeNames) {
        if (db.closed) {
          throw new window.DOMException('The database connection is closing.', 'InvalidStateError')
        }

        return createTransaction(stores[name], Array.isArray(storeNames) ? storeNames : [storeNames])
      },
      close() {
        db.closed = true
      },
    }

    connections.push(db)
    return db
  }

  return {
    stores,
    connections,

    // The browser closes a connection on its own (storage cleared, disk error): `close` fires only with `fire`.
    closeAbnormally(db = connections.at(-1), fire = true) {
      db.closed = true

      if (fire) {
        db.onclose?.({ target: db })
      }
    },

    open(name, version = 1) {
      const request = {
        result: undefined,
        readyState: 'pending',
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
      }

      queueMicrotask(() => {
        request.result = createDb(name)

        if (!stores[name] || (versions[name] ?? 0) < version) {
          const oldVersion = versions[name] ?? 0
          stores[name] ??= {}
          versions[name] = version
          request.onupgradeneeded?.({ target: request, oldVersion, newVersion: version })
        }

        queueMicrotask(() => {
          request.readyState = 'done'
          request.onsuccess?.({ target: request })
        })
      })

      return request
    },
  }
}
