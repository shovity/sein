import logger from './logger'

// JSON view over localStorage: `storage.key` reads and parses, `storage.key = value` serializes and writes.
export default new Proxy(
  {},
  {
    get(_, key) {
      const raw = window.localStorage[key]

      try {
        return raw && JSON.parse(raw)
      } catch {
        return logger.error('storage: Parse json fail, key: ', key)
      }
    },

    set(_, key, value) {
      window.localStorage[key] = JSON.stringify(value)
      return true
    },
  },
)
