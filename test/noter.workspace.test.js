import { describe, it, expect } from 'vitest'
import { bootApp } from './helpers/bootApp'
import { makeNote, NOW, DAY } from './helpers/fixtures'

// The workspace the click menu marks as the one shown.
const activeChip = () => document.querySelector('#menu_workspaces .active').textContent.trim()

describe('workspaces', () => {
  it('switches to 1, the trash and back to 0 with 2 workspaces', async () => {
    const n0 = makeNote({ workspace: 0 })
    const n1 = makeNote({ workspace: 1 })
    const trashed = makeNote({ workspace: -1, removeAt: NOW - DAY })
    const app = await bootApp({
      chromeLocal: { notes: [n0, n1, trashed], version: NOW - DAY },
      localStorage: { last_clear_trash: NOW },
    })
    expect(app.renderedNoteIds()).toEqual([n0.id])

    const steps = [
      [1, '1', [n1.id]],
      [-1, 'Trash 1', [trashed.id]],
      [0, '0', [n0.id]],
    ]

    for (const [workspace, label, ids] of steps) {
      await app.switchWorkspace(workspace)
      expect(app.ls('workspace')).toBe(workspace)
      expect(activeChip()).toBe(label)
      expect(app.renderedNoteIds()).toEqual(ids)
    }
  })

  it('real-shaped data with 3 workspaces switches through workspace 2', async () => {
    const n0 = makeNote({ id: '1712345678901', workspace: 0 })
    const n2 = makeNote({ id: '1712345678902', workspace: 2 })
    const trashed = makeNote({ id: '1712345678903', workspace: -1, removeAt: NOW - DAY })
    const app = await bootApp({
      chromeLocal: { notes: [n0, n2, trashed], version: NOW - DAY },
      localStorage: { config: { log_level: 'error', number_of_workspace: 3 }, workspace: 0, last_clear_trash: NOW },
    })

    const seen = []
    for (const workspace of [1, 2, -1, 0]) {
      await app.switchWorkspace(workspace)
      seen.push([app.ls('workspace'), app.renderedNoteIds()])
    }

    expect(seen).toEqual([
      [1, []],
      [2, [n2.id]],
      [-1, [trashed.id]],
      [0, [n0.id]],
    ])
  })

  it('boot from trash workspace goes back to 0', async () => {
    const n0 = makeNote({ workspace: 0 })
    const trashed = makeNote({ workspace: -1, removeAt: NOW - DAY })
    const app = await bootApp({
      chromeLocal: { notes: [n0, trashed], version: NOW - DAY },
      localStorage: { workspace: -1, last_clear_trash: NOW },
    })

    expect(app.ls('workspace')).toBe(0)
    await app.openMenu()
    expect(activeChip()).toBe('0')
    expect(app.renderedNoteIds()).toEqual([n0.id])
  })

  it('remove inside trash deletes permanently', async () => {
    const trashed = makeNote({ workspace: -1, removeAt: NOW - DAY })
    const app = await bootApp({
      chromeLocal: { notes: [trashed], version: NOW - DAY },
      localStorage: { last_clear_trash: NOW },
    })

    await app.switchWorkspace(-1)
    expect(app.renderedNoteIds()).toEqual([trashed.id])

    await app.click(`[click-emit="note_remove:${trashed.id}"]`)

    expect(app.storedNotes()).toEqual([])
    expect(app.renderedNoteIds()).toEqual([])
  })
})

describe('trash cleanup on boot', () => {
  it('drops trash older than 30 days and keeps the rest', async () => {
    const old = makeNote({ workspace: -1, removeAt: NOW - 31 * DAY })
    const recent = makeNote({ workspace: -1, removeAt: NOW - 29 * DAY })
    const live = makeNote({ workspace: 0, updatedAt: NOW - 400 * DAY })
    const app = await bootApp({ chromeLocal: { notes: [old, recent, live], version: NOW - DAY } })

    expect(app.storedNotes().map((n) => n.id)).toEqual([recent.id, live.id])
    expect(app.ls('last_clear_trash')).toBe(NOW)
  })

  it('does not run again soon after the last cleanup', async () => {
    const old = makeNote({ workspace: -1, removeAt: NOW - 31 * DAY })
    const app = await bootApp({
      chromeLocal: { notes: [old], version: NOW - DAY },
      localStorage: { last_clear_trash: NOW - 3600e3 },
    })

    expect(app.storedNotes().map((n) => n.id)).toEqual([old.id])
  })

  it('runs again a day after the last cleanup', async () => {
    const old = makeNote({ workspace: -1, removeAt: NOW - 31 * DAY })
    const app = await bootApp({
      chromeLocal: { notes: [old], version: NOW - DAY },
      localStorage: { last_clear_trash: NOW - DAY },
    })

    expect(app.storedNotes()).toEqual([])
  })
})
