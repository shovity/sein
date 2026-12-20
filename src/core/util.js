import storage from './storage'
import logger from './logger'

const util = {}

// Run now, then at most once per `wait`; the last call made during the wait runs when it ends.
util.throttle = (wait = 200) => {
  let locked = false
  let pending = null

  const execute = (handle) => {
    if (locked) {
      pending = handle
      return
    }

    locked = true
    handle()

    setTimeout(() => {
      locked = false

      if (pending) {
        const next = pending
        pending = null
        execute(next)
      }
    }, wait)
  }

  return { execute }
}

// Run only the last call, `wait` ms after calls stop.
util.debounce = (wait = 200) => {
  let timeout = null

  return {
    execute(handle) {
      clearTimeout(timeout)
      timeout = setTimeout(handle, wait)
    },
  }
}

// Run the last call of each animation frame.
util.raf = () => {
  let pending = null

  return {
    execute(handle) {
      const scheduled = pending !== null
      pending = handle

      if (!scheduled) {
        window.requestAnimationFrame(() => {
          const next = pending
          pending = null
          next()
        })
      }
    },
  }
}

// Run `handle` when the browser is idle (or on the next task where requestIdleCallback is missing).
util.idle = (handle) => (window.requestIdleCallback ? window.requestIdleCallback(handle) : setTimeout(handle, 0))

// Boot timing: a User Timing mark, and a debug line when the config asks for debug (logger.log_level is only set
// from the config at the end of boot).
util.mark = (name) => {
  performance.mark?.(name)

  if (storage.config?.log_level === 'debug') {
    logger.debug('perf:', name, performance.now().toFixed(1))
  }
}

export default util
