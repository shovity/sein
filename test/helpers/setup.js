import { afterEach, beforeEach, vi } from 'vitest'
import { cleanupApp } from './bootApp'
import { resetNoteIds } from './fixtures'

// The app reports problems through console.error (logger.error) without throwing, so an unexpected
// console.error fails the test. A test that expects one stubs console.error itself.
let consoleErrors = []

beforeEach(() => {
  resetNoteIds()
  consoleErrors = []
  vi.spyOn(console, 'error').mockImplementation((...args) => {
    consoleErrors.push(args)
  })
})

afterEach(() => {
  const errors = consoleErrors
  cleanupApp()

  if (errors.length) {
    throw new Error(`Unexpected console.error:\n${errors.map((args) => args.join(' ')).join('\n')}`)
  }
})

// Node provides these natively; polyfill only if the test environment lacks them.
if (!globalThis.crypto?.subtle) {
  const { webcrypto } = await import('node:crypto')
  Object.defineProperty(globalThis, 'crypto', { configurable: true, value: webcrypto })
}

if (typeof Blob.prototype.arrayBuffer !== 'function') {
  Blob.prototype.arrayBuffer = function () {
    return new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result)
      reader.onerror = () => reject(reader.error)
      reader.readAsArrayBuffer(this)
    })
  }
}
