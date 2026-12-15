import logger from './logger'
import event from './event'

// How many ancestors of the clicked element are searched for a click-emit attribute.
const MAX_DEPTH = 5

// "?a=1&b=2" becomes { a: '1', b: '2' }; any other payload stays a string.
const parsePayload = (payload) => {
  if (payload[0] !== '?') {
    return payload
  }

  const object = {}

  for (const pair of payload.slice(1).split('&')) {
    const [key, value] = pair.split('=')

    if (key !== '') {
      object[key] = value
    }
  }

  return object
}

const emitter = {}

// One delegated listener turns a click on `click-emit="name:payload"` into event.next(name, payload, ...).
emitter.click = () => {
  document.body.addEventListener('click', (domEvent) => {
    let target = domEvent.target

    for (let depth = 0; depth <= MAX_DEPTH && target; depth++, target = target.parentElement) {
      const clickEmit = target.getAttribute('click-emit')

      if (clickEmit) {
        const [name, ...rest] = clickEmit.split(':')
        event.next(name, parsePayload(rest.join(':')), { target, domEvent })
        return
      }
    }
  })

  logger.info('emiter: Click emiter mounted')
}

export default emitter
