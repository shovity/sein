import { describe, it, expect, vi } from 'vitest'
import { bootApp } from './helpers/bootApp'
import { makeNote, NOW, DAY } from './helpers/fixtures'

// Two notes closer than `spacing` count as overlapping (same rule as the sort layout).
const overlaps = (a, b, spacing = 10) =>
  a.x < b.x + b.w + spacing && a.x + a.w + spacing > b.x && a.y < b.y + b.h + spacing && a.y + a.h + spacing > b.y

const SIZES = [
  [300, 100],
  [300, 200],
  [250, 150],
  [400, 120],
  [200, 300],
  [300, 100],
]

const makeLayout = () => {
  const notes = SIZES.map(([w, h], i) => makeNote({ w, h, x: 37 * i + 3, y: 23 * i + 5, updatedAt: NOW - DAY }))
  const other = makeNote({ workspace: 1, x: 7, y: 7, updatedAt: NOW - DAY })
  return { notes, other }
}

const boot = (notes, localStorage = {}) =>
  bootApp({ chromeLocal: { notes, version: NOW - DAY }, localStorage: { last_clear_trash: NOW, ...localStorage } })

const expectPacked = (notes, maxX, maxY) => {
  for (const n of notes) {
    expect(n.x).toBeGreaterThanOrEqual(0)
    expect(n.y).toBeGreaterThanOrEqual(0)
    expect(n.x + n.w).toBeLessThanOrEqual(maxX)
    expect(n.y + n.h).toBeLessThanOrEqual(maxY)
  }

  for (let i = 0; i < notes.length; i++) {
    for (let j = i + 1; j < notes.length; j++) {
      expect(overlaps(notes[i], notes[j]), `${notes[i].id} overlaps ${notes[j].id}`).toBe(false)
    }
  }
}

describe('sort', () => {
  it('sort packs current workspace without overlap', async () => {
    const { notes, other } = makeLayout()
    const app = await boot([...notes, other])
    await app.advance(1000)

    await app.mouse('mousedown', '#btn_sort_note', { clientX: 0, clientY: 0 })
    await app.mouse('mouseup', null)

    const sorted = app.storedNotes().filter((n) => n.workspace === 0)
    expect(sorted).toHaveLength(SIZES.length)
    expectPacked(sorted, 1550, 900)

    for (const n of sorted) {
      expect(n.updatedAt).toBe(Date.now())
      expect(app.notePosition(n.id)).toEqual({ x: n.x, y: n.y })
    }
  })

  it('sort does not touch other workspaces', async () => {
    const { notes, other } = makeLayout()
    const app = await boot([...notes, other])

    await app.mouse('mousedown', '#btn_sort_note', { clientX: 0, clientY: 0 })
    await app.mouse('mouseup', null)

    expect(app.storedNotes().find((n) => n.id === other.id)).toEqual(other)
  })

  it('drag on sort button packs into the dragged area', async () => {
    const { notes } = makeLayout()
    const app = await boot(notes)

    await app.mouse('mousedown', '#btn_sort_note', { clientX: 0, clientY: 0 })
    await app.mouse('mousemove', null, { clientX: 900, clientY: 500, buttons: 1 })
    await app.advance(200)
    await app.mouse('mouseup', null)

    // The dragged point sets the area: width = clientX, height = clientY + 100.
    expectPacked(app.storedNotes(), 900, 600)
  })

  it('crowded workspace: every note is still placed on screen', async () => {
    // 40 notes of about 300x160 need more room than the 1550x900 sort area.
    // CURRENT BEHAVIOR: the column pass then stacks notes on top of each other (it shifts a note past one
    // overlapping note without re-checking the others), so the random-position fallback is practically
    // unreachable. Only "on screen" is pinned here, not "no overlap".
    const crowded = Array.from({ length: 40 }, (_, i) => makeNote({ w: 300, h: 200 - (i % 3) * 40, x: i, y: i }))
    const app = await boot(crowded)
    vi.spyOn(Math, 'random').mockReturnValue(0.5)
    await app.advance(1000)

    await app.mouse('mousedown', '#btn_sort_note', { clientX: 0, clientY: 0 })
    await app.mouse('mouseup', null)

    const sorted = app.storedNotes()
    expect(sorted).toHaveLength(40)
    for (const n of sorted) {
      expect(n.x).toBeGreaterThanOrEqual(0)
      expect(n.y).toBeGreaterThanOrEqual(0)
      expect(n.x + n.w).toBeLessThanOrEqual(1550)
      expect(n.y + n.h).toBeLessThanOrEqual(900)
      expect(n.updatedAt).toBe(Date.now())
    }
  })

  it('tiny mouse jitter while holding the sort button does not re-sort', async () => {
    const { notes } = makeLayout()
    const app = await boot(notes)

    await app.mouse('mousedown', '#btn_sort_note', { clientX: 0, clientY: 0 })
    await app.advance(200)
    const afterClick = app.storedNotes()

    await app.mouse('mousemove', null, { clientX: 3, clientY: 3, buttons: 1 })
    await app.advance(200)
    await app.mouse('mouseup', null)

    expect(app.storedNotes()).toEqual(afterClick)
  })

  it('sort with no notes at all changes nothing', async () => {
    const app = await boot([])
    const versionBefore = app.chrome.storage.local.data.version

    await app.mouse('mousedown', '#btn_sort_note', { clientX: 0, clientY: 0 })
    await app.mouse('mouseup', null)

    expect(app.chrome.storage.local.data.version).toBe(versionBefore)
    expect(app.storedNotes()).toEqual([])
  })

  it('sort on empty workspace changes nothing', async () => {
    const { notes } = makeLayout()
    const app = await boot(notes, { workspace: 1 })
    const versionBefore = app.chrome.storage.local.data.version

    await app.mouse('mousedown', '#btn_sort_note', { clientX: 0, clientY: 0 })
    await app.mouse('mouseup', null)

    expect(app.chrome.storage.local.data.version).toBe(versionBefore)
    expect(app.storedNotes()).toEqual(notes)
  })
})
