import { describe, it, expect, afterEach, vi } from 'vitest'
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

const marks = () => [...document.querySelectorAll('#palette_list .palette-title mark')].map((el) => el.textContent)
const search = async (app, text) => {
  await open(app)
  await type(app, text)
}

describe('palette: search', () => {
  it('matches without accents, both ways', async () => {
    const bill = makeNote({ msg: 'Hóa đơn điện nước' })
    const trip = makeNote({ msg: 'Đà Lạt tháng 1' })
    const app = await boot({ notes: [bill, trip] })

    await search(app, 'hoa don')
    expect(titles()).toEqual(['Hóa đơn điện nước'])
    expect(marks()).toEqual(['Hóa đơn'])

    await type(app, 'HÓA')
    expect(titles()).toEqual(['Hóa đơn điện nước'])

    await type(app, 'da lat')
    expect(titles()).toEqual(['Đà Lạt tháng 1'])
  })

  it('a substring ranks above letters in order', async () => {
    const app = await boot({
      bookmarkTree: tree([
        { url: 'https://playwright.dev/', title: 'Playwright docs' },
        { url: 'https://pwd.test/', title: 'PWD manual' },
      ]),
    })

    await search(app, 'pwd')
    expect(groups()).toEqual(['Bookmarks'])
    expect(titles()).toEqual(['PWD manual', 'Playwright docs'])
    expect(marks()).toEqual(['PWD', 'P', 'w', 'd'])
  })

  it('the start of a title ranks above a word start, above the middle of a word', async () => {
    const notes = ['explanation', 'my plan', 'plan Q1'].map((msg) => makeNote({ msg, editedAt: NOW - DAY }))
    const app = await boot({ notes })

    await search(app, 'plan')
    expect(titles()).toEqual(['plan Q1', 'my plan', 'explanation'])
  })

  it('finds a note by a later line, and shows its first line', async () => {
    const note = makeNote({ msg: 'Server notes<br>cron at 03:00<div>logs in /var/log</div>' })
    const app = await boot({ notes: [note] })

    await search(app, '/var/log')
    expect(titles()).toEqual(['Server notes'])
    expect(rows()[0].querySelector('.palette-sub').textContent).toBe('WS 0')
  })

  it('searches the visible text of a note only', async () => {
    const note = makeNote({ msg: '<b class="abc123">hello</b>' })
    const app = await boot({ notes: [note] })

    await search(app, 'abc123')
    expect(document.querySelector('.palette-empty').textContent).toBe('No results')

    await type(app, 'hello')
    expect(titles()).toEqual(['hello'])
  })

  it('shows titles as text, never as markup', async () => {
    const evil = '<img src=x onerror=alert(1)>'
    const note = makeNote({ msg: '&lt;b&gt;bold&lt;/b&gt;' })
    const app = await boot({ notes: [note], bookmarkTree: tree([{ url: 'https://evil.test/', title: evil }]) })

    await search(app, 'onerror')
    expect(titles()).toEqual([evil])
    expect(document.querySelector('#palette_list .palette-title img')).toBeNull()

    await type(app, 'bold')
    expect(titles()).toEqual(['<b>bold</b>'])
  })

  it('never finds a note in the trash', async () => {
    const trashed = makeNote({ msg: 'secret plan', workspace: TRASH, removeAt: NOW })
    const app = await boot({ notes: [trashed] })
    await app.advance(1000)

    await search(app, 'secret')
    expect(document.querySelector('.palette-empty').textContent).toBe('No results')
  })

  it('finds bookmarks by url, and lists a site once when it is in both lists', async () => {
    const app = await boot({
      topSites: [{ url: 'https://github.com/', title: 'GitHub top' }],
      bookmarkTree: tree([
        { title: 'Dev', children: [{ url: 'https://github.com/', title: 'GitHub' }] },
        { url: 'javascript:alert(1)', title: 'Bookmarklet github' },
      ]),
    })

    await search(app, 'github.com')
    expect(titles()).toEqual(['GitHub'])
    expect(rows()[0].querySelector('.palette-sub').textContent).toBe('github.com')
  })

  it('lists the groups that have results, in order', async () => {
    const note = makeNote({ msg: 'settings to try' })
    const app = await boot({ notes: [note], bookmarkTree: tree([{ url: 'https://s.test/', title: 'Settings page' }]) })

    await search(app, 'settings')
    expect(groups()).toEqual(['Bookmarks', 'Notes', 'Commands'])
  })

  // A 900px tall window fits 15 result rows.
  it('shows the rows that fit (15 at 900px), at least 2 per group, with +N more', async () => {
    const marks20 = [...Array(20).keys()].map((n) => ({ url: `https://b${n}.test/`, title: `qz bookmark ${n}` }))
    const notes = [...Array(20).keys()].map((n) => makeNote({ msg: `about qz ${n}` }))
    const app = await boot({ notes, bookmarkTree: tree(marks20) })

    await search(app, 'qz')
    expect(kinds().filter((k) => k === 'bookmark')).toHaveLength(13)
    expect(kinds().filter((k) => k === 'note')).toHaveLength(2)
    expect(
      rows()
        .filter((el) => el.dataset.kind === 'more')
        .map((el) => el.textContent.trim()),
    ).toEqual(['+7 more bookmarks', '+18 more notes'])
  })

  it('a group with few results leaves its rows to the others', async () => {
    const notes = [...Array(20).keys()].map((n) => makeNote({ msg: `about qz ${n}` }))
    const app = await boot({ notes, bookmarkTree: tree([{ url: 'https://b.test/', title: 'qz one' }]) })

    await search(app, 'qz')
    expect(kinds()).toEqual(['bookmark', ...Array(14).fill('note'), 'more'])
  })

  it('+N more shows the whole group, until the query changes', async () => {
    const marks20 = [...Array(20).keys()].map((n) => ({ url: `https://b${n}.test/`, title: `qz bookmark ${n}` }))
    const notes = [...Array(20).keys()].map((n) => makeNote({ msg: `about qz ${n}` }))
    const app = await boot({ notes, bookmarkTree: tree(marks20) })
    await search(app, 'qz')

    for (let i = 0; i < 13; i++) {
      key('ArrowDown', {}, input())
    }

    expect(rows()[selected()].dataset.kind).toBe('more')
    key('Enter', {}, input())
    await app.flush()

    expect(kinds().filter((k) => k === 'bookmark')).toHaveLength(20)
    expect(selected()).toBe(13)
    expect(titles()[13]).toBe('qz bookmark 13')

    await type(app, 'qz ')
    expect(kinds().filter((k) => k === 'bookmark')).toHaveLength(13)
  })

  it('> lists only commands, all of them', async () => {
    const note = makeNote({ msg: 'workspace notes' })
    const app = await boot({ notes: [note] })

    await search(app, '>')
    expect(groups()).toEqual(['Commands'])
    expect(titles()).toEqual([
      'New note',
      'Sort notes',
      'Settings',
      'Workspace 0',
      'Workspace 1',
      'Workspace 2',
      'Workspace 3',
      'Workspace 4',
      'Workspace 5',
      'Trash',
      'Next wallpaper',
      'Previous wallpaper',
      'Backup',
    ])

    await type(app, '>work')
    expect(titles()).toEqual(['Workspace 0', 'Workspace 1', 'Workspace 2', 'Workspace 3', 'Workspace 4', 'Workspace 5'])
  })

  it('follows the notes in memory', async () => {
    const app = await boot()
    await search(app, 'foo')
    expect(rows()).toHaveLength(0)

    const note = makeNote({ msg: 'foo bar', updatedAt: NOW })
    app.chrome.simulateExternalChange({ [`note_${note.id}`]: { newValue: note } })
    await app.advance(1000)
    await type(app, 'foo')

    expect(titles()).toEqual(['foo bar'])
  })
})

const rowOf = (text) => rows().find((el) => el.querySelector('.palette-title').textContent === text)
const choose = async (app, text, opts = {}) => {
  const index = rows().indexOf(rowOf(text))
  expect(index).toBeGreaterThanOrEqual(0)

  for (let i = 0; i < index; i++) {
    key('ArrowDown', {}, input())
  }

  key('Enter', opts, input())
  await app.flush()
}

describe('palette: actions', () => {
  const site = { url: 'https://docs.test/', title: 'Docs' }

  it('Enter opens a bookmark here, Ctrl+Enter in a new tab', async () => {
    const app = await boot({ bookmarkTree: tree([site]) })

    await search(app, 'docs')
    await choose(app, 'Docs')
    expect(app.chrome.tabs.opened).toEqual([{ op: 'update', url: site.url }])
    expect(paletteOpen()).toBe(false)

    await search(app, 'docs')
    await choose(app, 'Docs', { ctrlKey: true })
    expect(app.chrome.tabs.opened[1]).toEqual({ op: 'create', url: site.url, active: false })
    expect(paletteOpen()).toBe(false)
  })

  it('a click opens a bookmark, Ctrl+click and a middle click in a new tab', async () => {
    const app = await boot({ bookmarkTree: tree([site]) })

    await search(app, 'docs')
    await app.click(rowOf('Docs'))
    expect(app.chrome.tabs.opened).toEqual([{ op: 'update', url: site.url }])

    await search(app, 'docs')
    rowOf('Docs').dispatchEvent(new window.MouseEvent('click', { bubbles: true, ctrlKey: true }))
    await app.flush()

    await search(app, 'docs')
    rowOf('Docs').dispatchEvent(new window.MouseEvent('auxclick', { bubbles: true, button: 1 }))
    await app.flush()

    expect(app.chrome.tabs.opened.slice(1)).toEqual([
      { op: 'create', url: site.url, active: false },
      { op: 'create', url: site.url, active: false },
    ])
    expect(paletteOpen()).toBe(false)
  })

  it('Enter on a note in another workspace switches to it and shows the note', async () => {
    const here = makeNote({ msg: 'here', workspace: 0 })
    const there = makeNote({ msg: 'meeting notes', workspace: 1 })
    const app = await boot({ notes: [here, there], localStorage: { workspace: 0 } })
    await app.advance(1000)
    const writes = app.chrome.storage.local.writes.length

    await search(app, 'meeting')
    await choose(app, 'meeting notes')

    expect(paletteOpen()).toBe(false)
    expect(app.ls('workspace')).toBe(1)
    expect(app.renderedNoteIds()).toEqual([there.id])
    expect(app.noteEl(there.id).classList.contains('note-flash')).toBe(true)
    expect(document.activeElement).toBe(app.noteEl(there.id).querySelector('.note-editor'))
    expect(app.chrome.storage.local.writes.slice(writes)).toEqual([])

    await app.advance(1300)
    expect(app.noteEl(there.id).classList.contains('note-flash')).toBe(false)
  })

  it('Enter on a note here does not switch; Ctrl+Enter does the same as Enter', async () => {
    const note = makeNote({ msg: 'shopping list', workspace: 0 })
    const app = await boot({ notes: [note], localStorage: { workspace: 0 } })
    const editor = app.noteEl(note.id).querySelector('.note-editor')

    await search(app, 'shopping')
    await choose(app, 'shopping list', { ctrlKey: true })

    expect(app.ls('workspace')).toBe(0)
    expect(app.chrome.tabs.opened).toEqual([])
    expect(app.noteEl(note.id).classList.contains('note-flash')).toBe(true)
    expect(document.activeElement).toBe(editor)
  })

  it('a note removed while the palette is open: Enter only closes it', async () => {
    const note = makeNote({ msg: 'gone soon', workspace: 1 })
    const app = await boot({ notes: [note], localStorage: { workspace: 0 } })
    await app.advance(1000)

    await search(app, 'gone')
    app.chrome.simulateExternalChange({ [`note_${note.id}`]: { oldValue: note } })
    await app.advance(1000)
    await choose(app, 'gone soon')

    expect(paletteOpen()).toBe(false)
    expect(app.ls('workspace')).toBe(0)
  })

  it('New note: in the middle of the screen, ready to type', async () => {
    const app = await boot()

    await search(app, '>new')
    await choose(app, 'New note')

    const [note] = app.storedNotes()
    expect(note).toMatchObject({ x: 650, y: 400, workspace: 0 })
    expect(document.activeElement).toBe(app.noteEl(note.id).querySelector('.note-editor'))
  })

  it('Sort notes, Workspace n, Trash and Settings run', async () => {
    const note = makeNote({ msg: 'a', x: 900, y: 700 })
    const app = await boot({ notes: [note], localStorage: { workspace: 0 } })
    await app.advance(1000)

    await search(app, '>sort')
    await choose(app, 'Sort notes')
    expect(app.storedNotes()[0].updatedAt).toBe(Date.now())

    await search(app, '>')
    await choose(app, 'Workspace 1')
    expect(app.ls('workspace')).toBe(1)

    await search(app, '>trash')
    await choose(app, 'Trash')
    expect(app.ls('workspace')).toBe(TRASH)

    await search(app, '>settings')
    await choose(app, 'Settings')
    expect(document.querySelector('#setting').classList.contains('open')).toBe(true)
  })

  it('Next and Previous wallpaper slide through the wallpapers', async () => {
    const app = await boot()
    const wall = () => document.querySelector('#wall').style.backgroundImage

    await search(app, '>next wall')
    await choose(app, 'Next wallpaper')
    expect(wall()).toContain('img/w1.jpg')

    await search(app, '>previous wall')
    await choose(app, 'Previous wallpaper')
    expect(wall()).toContain('img/w0.jpg')
  })

  it('Backup downloads a backup', async () => {
    const app = await boot()
    let download = null
    vi.spyOn(window.HTMLAnchorElement.prototype, 'click').mockImplementation(function () {
      download = this.download
    })

    await search(app, '>backup')
    await choose(app, 'Backup')
    await app.waitFor(() => download)

    expect(download).toMatch(/^sein-backup-/)
  })
})

describe('palette: +N more by click', () => {
  it('a click on +N more opens the group and keeps the palette open', async () => {
    const notes = [...Array(20).keys()].map((n) => makeNote({ msg: `about qz ${n}` }))
    const app = await boot({ notes })
    await search(app, 'qz')

    await app.click(rows().find((el) => el.dataset.kind === 'more'))

    expect(paletteOpen()).toBe(true)
    expect(kinds().filter((k) => k === 'note')).toHaveLength(20)
  })
})

describe('palette: review fixes', () => {
  it('opening closes the Settings panel', async () => {
    const app = await boot()
    await app.menu('#menu_settings')
    expect(document.querySelector('#setting').classList.contains('open')).toBe(true)

    await open(app)

    expect(paletteOpen()).toBe(true)
    expect(document.querySelector('#setting').classList.contains('open')).toBe(false)
  })

  it('Escape puts the caret back where it was in the note', async () => {
    const note = makeNote({ msg: 'hello world' })
    const app = await boot({ notes: [note] })
    const editor = document.querySelector(`[note-editor-id="${note.id}"]`)
    editor.focus()
    const range = document.createRange()
    range.setStart(editor.firstChild, 5)
    range.collapse(true)
    window.getSelection().removeAllRanges()
    window.getSelection().addRange(range)

    ctrlP(editor)
    await app.flush()
    // Chrome moves the selection into the focused input; jsdom does not.
    window.getSelection().removeAllRanges()
    key('Escape', {}, input())
    await app.flush()

    const caret = window.getSelection().getRangeAt(0)
    expect(document.activeElement).toBe(editor)
    expect(caret.startContainer).toBe(editor.firstChild)
    expect(caret.startOffset).toBe(5)
    expect(caret.collapsed).toBe(true)
  })

  it('keys that end an IME composition are left to it', async () => {
    const app = await boot({ bookmarkTree: tree([{ url: 'https://docs.test/', title: 'Docs' }]) })
    await search(app, 'docs')

    key('Enter', { isComposing: true }, input())
    key('Escape', { isComposing: true }, input())
    key('ArrowDown', { isComposing: true }, input())
    await app.flush()

    expect(paletteOpen()).toBe(true)
    expect(app.chrome.tabs.opened).toEqual([])
    expect(selected()).toBe(0)
  })

  it('typing does not parse the notes again', async () => {
    const notes = [...Array(30).keys()].map((n) => makeNote({ msg: `note <b>${n}</b> about things` }))
    const app = await boot({ notes })
    await search(app, 'no')

    const create = vi.spyOn(document, 'createElement')
    await type(app, 'not')
    await type(app, 'note')

    expect(create.mock.calls.filter(([tag]) => tag === 'template')).toHaveLength(0)
    expect(kinds().filter((k) => k === 'note').length).toBeGreaterThan(0)
  })
})

describe('palette: note snippets', () => {
  const snippet = (i = 0) => rows()[i].querySelector('.palette-snippet')

  it('a match in the body of a note shows its line, highlighted, after the title', async () => {
    const note = makeNote({ msg: 'Server notes<br>cron at 03:00<div>logs in /var/log/sein</div>' })
    const app = await boot({ notes: [note] })

    await search(app, '/var/log')
    expect(titles()).toEqual(['Server notes'])
    expect(snippet().textContent).toBe('logs in /var/log/sein')
    expect([...snippet().querySelectorAll('mark')].map((el) => el.textContent)).toEqual(['/var/log'])
  })

  it('a long line is cut before the match', async () => {
    const long = `${'word '.repeat(30)}needle and more`
    const note = makeNote({ msg: `Title<br>${long}` })
    const app = await boot({ notes: [note] })

    await search(app, 'needle')
    expect(snippet().textContent.startsWith('…')).toBe(true)
    expect(snippet().textContent.endsWith('needle and more')).toBe(true)
    expect(snippet().querySelector('mark').textContent).toBe('needle')
  })

  it('a match in the title shows no snippet', async () => {
    const note = makeNote({ msg: 'needle here<br>and a needle there' })
    const app = await boot({ notes: [note] })

    await search(app, 'needle')
    expect(marks()).toEqual(['needle'])
    expect(snippet()).toBeNull()
  })

  it('the input asks for bookmarks, notes and commands', async () => {
    await boot()
    expect(input().placeholder).toBe('Search bookmarks, notes and commands')
  })
})

describe('palette: rows follow the window height', () => {
  const tall = { w: 1600, h: 1400 }
  const sites20 = [...Array(20).keys()].map(site)
  const notes20 = () => [...Array(20).keys()].map((n) => makeNote({ msg: `about qz ${n}`, editedAt: NOW - n * 1000 }))
  const count = (kind) => kinds().filter((k) => k === kind).length

  it('the empty input shows more on a taller window: 17 sites, 11 notes, 3 commands at 1400px', async () => {
    const app = await boot({ notes: notes20(), topSites: sites20, viewport: tall })
    await open(app)

    expect([count('bookmark'), count('note'), count('command')]).toEqual([17, 11, 3])
  })

  it('notes take the rows Most visited does not fill', async () => {
    const app = await boot({ notes: notes20(), topSites: sites20.slice(0, 5), viewport: tall })
    await open(app)

    expect([count('bookmark'), count('note'), count('command')]).toEqual([5, 20, 3])
  })

  it('a search shows the rows that fit: 29 at 1400px', async () => {
    const marks20 = [...Array(20).keys()].map((n) => ({ url: `https://b${n}.test/`, title: `qz bookmark ${n}` }))
    const app = await boot({ notes: notes20(), bookmarkTree: tree(marks20), viewport: tall })
    await search(app, 'qz')

    expect([count('bookmark'), count('note')]).toEqual([20, 9])
  })

  it('a short window keeps the old counts: 10 sites, 5 notes, 3 commands, 12 results', async () => {
    const short = { w: 1600, h: 500 }
    const app = await boot({ notes: notes20(), topSites: sites20, viewport: short })
    await open(app)
    expect([count('bookmark'), count('note'), count('command')]).toEqual([10, 5, 3])

    await type(app, 'qz')
    expect(count('note')).toBe(12)
  })
})
