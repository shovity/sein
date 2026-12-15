const LEVELS = ['debug', 'info', 'warning', 'error']

const noop = () => undefined

const logger = {
  log_level: 'debug',
}

// Getters, so that a change of log_level (and a spy on console) applies to the next call.
const define = (level, method, color) => {
  Object.defineProperty(logger, level, {
    get() {
      if (LEVELS.indexOf(this.log_level.toLowerCase()) > LEVELS.indexOf(level)) {
        return noop
      }

      return console[method].bind(console, `%c${level.toUpperCase().padEnd(7)}:`, `color: ${color}`)
    },
  })
}

define('debug', 'debug', '#6c757d')
define('info', 'info', '#17a2b8')
define('warning', 'warn', '#ffc107')
define('error', 'error', '#dc3545')

export default logger
