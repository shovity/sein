export const NOW = Date.UTC(2026, 11, 15, 12, 0, 0)
export const DAY = 864e5
export const SYNC_URL = 'https://sync.test/api#s3cret'

let nextId = 1000

// Note ids must be numeric strings: the app uses `+id` when dragging a note.
export const makeNote = (overrides = {}) => ({
  id: String(nextId++),
  msg: 'note',
  x: 100,
  y: 100,
  w: 300,
  h: 100,
  workspace: 0,
  status: 'default',
  updatedAt: NOW - DAY,
  ...overrides,
})

export const resetNoteIds = () => {
  nextId = 1000
}
