import { describe, it, expect, afterEach } from 'vitest'
import { bootApp } from './helpers/bootApp'
import { makeNote, NOW, DAY } from './helpers/fixtures'

const TRASH = -1

const entryOf = (note) => ({ w: note.workspace, u: note.updatedAt })
const indexOf = (notes) => Object.fromEntries(notes.map((note) => [`i:${note.id}`, entryOf(note)]))
const keysOf = (notes) => Object.fromEntries(notes.map((note) => [`note_${note.id}`, note]))

// Boot with the notes stored as note_<id> keys and a matching index.
const boot = ({ notes = [], localStorage = {}, ...options } = {}) =>
  bootApp({
    chromeLocal: keysOf(notes),
    localStorage: { last_clear_trash: NOW, ...indexOf(notes), ...localStorage },
    ...options,
  })

const site = (n) => ({ url: `https://site${n}.test/`, title: `Site ${n}` })
const tree = (children) => [{ children: [{ title: 'Bookmarks bar', parentId: '0', children }] }]

const key = (k, opts = {}, target = window) => {
  const e = new window.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...opts })
  target.dispatchEvent(e)
  return e
}

// Ctrl+P on `target`. Returns whether the browser's own action (print) was cancelled.
const ctrlP = (target = window, opts = {}) => key('p', { ctrlKey: true, ...opts }, target).defaultPrevented

const paletteOpen = () => document.querySelector('#palette').classList.contains('open')
const input = () => document.querySelector('#palette_input')
const rows = () => [...document.querySelectorAll('#palette_list .palette-item')]
const titles = () => rows().map((el) => el.querySelector('.palette-title').textContent)
const kinds = () => rows().map((el) => el.dataset.kind)
const groups = () => [...document.querySelectorAll('#palette_list .palette-group')].map((el) => el.textContent)
const selected = () => rows().findIndex((el) => el.classList.contains('selected'))

const type = async (app, text) => {
  input().value = text
  input().dispatchEvent(new window.Event('input', { bubbles: true }))
  await app.flush()
}

const open = async (app) => {
  ctrlP()
  await app.flush()
}

let idle = []

const holdIdle = () => {
  idle = []
  window.requestIdleCallback = (cb) => idle.push(cb)
}

afterEach(() => {
  delete window.requestIdleCallback
})

describe('palette: opening and closing', () => {
  it('Ctrl+P opens and is cancelled; Ctrl+P again and Escape close', async () => {
    const app = await boot()
    expect(paletteOpen()).toBe(false)

    expect(ctrlP()).toBe(true)
    await app.flush()
    expect(paletteOpen()).toBe(true)
    expect(document.activeElement).toBe(input())

    expect(ctrlP()).toBe(true)
    await app.flush()
    expect(paletteOpen()).toBe(false)

    await open(app)
    key('Escape')
    await app.flush()
    expect(paletteOpen()).toBe(false)

    expect(ctrlP(window, { ctrlKey: false, metaKey: true })).toBe(true)
    await app.flush()
    expect(paletteOpen()).toBe(true)
  })

  it('other keys do not open it', async () => {
    const app = await boot()

    expect(ctrlP(window, { shiftKey: true })).toBe(false)
    expect(ctrlP(window, { altKey: true })).toBe(false)
    key('p')
    await app.flush()
    expect(paletteOpen()).toBe(false)
  })

  it('opens from inside a note and gives the caret back on Escape', async () => {
    const note = makeNote({ msg: 'hello' })
    const app = await boot({ notes: [note] })
    const editor = document.querySelector(`[note-editor-id="${note.id}"]`)
    editor.focus()

    expect(ctrlP(editor)).toBe(true)
    await app.flush()
    expect(paletteOpen()).toBe(true)

    key('Escape', {}, input())
    await app.flush()
    expect(paletteOpen()).toBe(false)
    expect(document.activeElement).toBe(editor)
  })

  it('a click outside closes it, a click inside does not', async () => {
    const app = await boot()
    await open(app)

    await app.click('#palette_input')
    expect(paletteOpen()).toBe(true)

    await app.click('#wall_video')
    expect(paletteOpen()).toBe(false)
  })

  it('opening closes the click menu', async () => {
    const app = await boot()
    await app.openMenu()
    expect(document.querySelector('#menu_click').classList.contains('open')).toBe(true)

    await open(app)
    expect(document.querySelector('#menu_click').classList.contains('open')).toBe(false)
  })

  it('each open starts empty', async () => {
    const app = await boot({ topSites: [site(1)] })
    await open(app)
    await type(app, 'zzz')
    key('Escape')

    await open(app)
    expect(input().value).toBe('')
    expect(groups()).toContain('Most visited')
  })
})

describe('palette: empty input', () => {
  it('shows 10 Most visited, 5 Recent notes and 3 Commands', async () => {
    const sites = [...Array(12).keys()].map(site)
    const notes = [...Array(7).keys()].map((i) =>
      makeNote({ msg: `note ${i}`, workspace: i % 2, editedAt: NOW - (10 - i) * DAY, updatedAt: NOW - DAY }),
    )
    const trashed = makeNote({ msg: 'trashed', workspace: TRASH, removeAt: NOW, editedAt: NOW - 1000 })
    const blank = makeNote({ msg: '<br>', editedAt: NOW - 1000 })
    const app = await boot({ notes: [...notes, trashed, blank], topSites: sites })
    await app.advance(1000)

    await open(app)

    expect(groups()).toEqual(['Most visited', 'Recent notes', 'Commands'])
    expect(titles()).toEqual([
      ...sites.slice(0, 10).map((s) => s.title),
      'note 6',
      'note 5',
      'note 4',
      'note 3',
      'note 2',
      'New note',
      'Sort notes',
      'Settings',
    ])
    expect(
      kinds()
        .slice(0, 10)
        .every((k) => k === 'bookmark'),
    ).toBe(true)
  })

  it('recent notes fall back to updatedAt', async () => {
    const edited = makeNote({ msg: 'edited', editedAt: NOW - 5 * DAY, updatedAt: NOW - 5 * DAY })
    const old = makeNote({ msg: 'no editedAt', updatedAt: NOW - DAY })
    const app = await boot({ notes: [edited, old] })

    await open(app)

    expect(titles().slice(0, 2)).toEqual(['no editedAt', 'edited'])
  })

  it('reads a workspace not loaded yet', async () => {
    holdIdle()
    const here = makeNote({ msg: 'here', workspace: 0, updatedAt: NOW - 2 * DAY })
    const there = makeNote({ msg: 'over there', workspace: 2, updatedAt: NOW - DAY })
    const app = await boot({
      notes: [here, there],
      localStorage: { config: { log_level: 'error', number_of_workspace: 3 }, workspace: 0 },
    })
    const readKeys = () => app.chrome.storage.local.reads.flatMap((read) => read.keys ?? [])
    expect(readKeys()).not.toContain(`note_${there.id}`)

    await open(app)

    expect(readKeys()).toContain(`note_${there.id}`)
    expect(titles().slice(0, 2)).toEqual(['over there', 'here'])
  })

  it('arrows move the selection and wrap', async () => {
    const app = await boot({ topSites: [site(1), site(2)] })
    await open(app)
    const count = rows().length

    expect(selected()).toBe(0)
    key('ArrowDown', {}, input())
    expect(selected()).toBe(1)
    key('ArrowUp', {}, input())
    key('ArrowUp', {}, input())
    expect(selected()).toBe(count - 1)
    key('ArrowDown', {}, input())
    expect(selected()).toBe(0)
  })

  it('bookmarks come from the tree too', async () => {
    const app = await boot({ topSites: [], bookmarkTree: tree([{ url: 'https://a.test/', title: 'A' }]) })
    await open(app)

    // The empty input shows Most visited only; the tree is searched (see search tests).
    expect(groups()).toEqual(['Commands'])
  })
})
