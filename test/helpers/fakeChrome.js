// chrome.storage serializes values like JSON (Date becomes a string, undefined is dropped).
const clone = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)))

const createEvent = () => {
  const listeners = []
  return {
    listeners,
    addListener: (fn) => listeners.push(fn),
    removeListener(fn) {
      const index = listeners.indexOf(fn)

      if (index >= 0) {
        listeners.splice(index, 1)
      }
    },
  }
}

/**
 * In-memory stand-in for the parts of the chrome.* API the app uses.
 * chrome.storage.local stores and returns clones, like the real (serializing) API.
 */
export const createFakeChrome = ({
  local = {},
  topSites = [],
  bookmarkTree = [{ children: [{ title: 'Bookmarks bar', parentId: '0', children: [] }] }],
} = {}) => {
  const data = clone(local)
  const onChanged = createEvent()
  const writes = []
  const reads = []

  const notifyChanged = (changes, namespace) => {
    for (const fn of [...onChanged.listeners]) {
      fn(changes, namespace)
    }
  }

  const pick = (keys) => {
    if (keys === undefined || keys === null) {
      return clone(data)
    }

    const list = Array.isArray(keys) ? keys : typeof keys === 'string' ? [keys] : Object.keys(keys)
    const result = {}

    for (const key of list) {
      if (key in data) {
        result[key] = clone(data[key])
      } else if (typeof keys === 'object' && !Array.isArray(keys)) {
        result[key] = clone(keys[key])
      }
    }

    return result
  }

  const storageLocal = {
    data,

    get(keys, cb) {
      if (typeof keys === 'function') {
        cb = keys
        keys = undefined
      }

      const list =
        keys === undefined || keys === null
          ? null
          : typeof keys === 'string'
          ? [keys]
          : Array.isArray(keys)
          ? [...keys]
          : Object.keys(keys)
      reads.push({ keys: list })
      const result = pick(keys)

      if (cb) {
        queueMicrotask(() => cb(result))
      }

      return Promise.resolve(result)
    },

    // Every get call: { keys: null } for get()/get(null), else the requested keys as an array.
    reads,

    getKeys: () => Promise.resolve(Object.keys(data)),

    // Every set/remove call, in order, so tests can assert which keys a save touched.
    writes,

    remove(keys, cb) {
      const list = Array.isArray(keys) ? keys : [keys]
      const changes = {}
      writes.push({ op: 'remove', keys: [...list] })

      for (const key of list) {
        if (key in data) {
          changes[key] = { oldValue: clone(data[key]) }
          delete data[key]
        }
      }

      queueMicrotask(() => {
        notifyChanged(changes, 'local')
        cb?.()
      })

      return Promise.resolve()
    },

    set(items, cb) {
      const changes = {}
      writes.push({ op: 'set', keys: Object.keys(items) })

      for (const [key, value] of Object.entries(items)) {
        changes[key] = { oldValue: clone(data[key]), newValue: clone(value) }
        data[key] = clone(value)
      }

      queueMicrotask(() => {
        notifyChanged(changes, 'local')
        cb?.()
      })

      return Promise.resolve()
    },
  }

  // Like the chrome.* APIs: callback if one is given, a promise either way.
  const answer = (cb, value) => {
    const result = clone(value)

    if (cb) {
      queueMicrotask(() => cb(result))
    }

    return Promise.resolve(result)
  }

  const bookmarkEvents = {
    onCreated: createEvent(),
    onRemoved: createEvent(),
    onChanged: createEvent(),
    onMoved: createEvent(),
  }

  const fake = {
    storage: {
      local: storageLocal,
      onChanged,
    },

    // Simulate another tab writing to chrome.storage (does not touch `data`).
    simulateExternalChange(changes, namespace = 'local') {
      notifyChanged(clone(changes), namespace)
    },

    topSites: {
      get: (cb) => answer(cb, fake.fixtures.topSites),
    },

    bookmarks: {
      ...bookmarkEvents,
      getTree: (cb) => answer(cb, fake.fixtures.bookmarkTree),
      fire(name, ...args) {
        for (const fn of bookmarkEvents[name].listeners) {
          fn(...args)
        }
      },
    },

    runtime: {
      getURL: (path) => `chrome-extension://test${path}`,
    },

    // The page's own tab, and its zoom factor (fixtures.zoom).
    // update / create are recorded in `opened` ({ op, ...props }).
    tabs: {
      opened: [],
      getCurrent: (cb) => answer(cb, { id: 7 }),
      getZoom: (tabId, cb) => answer(cb, fake.fixtures.zoom),
      update(props, cb) {
        fake.tabs.opened.push({ op: 'update', ...props })
        return answer(cb, { id: 7, ...props })
      },
      create(props, cb) {
        fake.tabs.opened.push({ op: 'create', ...props })
        return answer(cb, { id: 8, ...props })
      },
    },

    // Mutable so a test can change what topSites / getTree / getZoom return later.
    fixtures: { topSites, bookmarkTree, zoom: 1 },
  }

  return fake
}
