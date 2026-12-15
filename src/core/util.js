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

export default util
