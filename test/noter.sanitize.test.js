import { describe, it, expect } from 'vitest'
import { bootApp } from './helpers/bootApp'
import { makeNote, NOW, DAY } from './helpers/fixtures'

const boot = (notes, extra = {}) =>
  bootApp({
    chromeLocal: { notes, version: NOW - DAY },
    localStorage: { last_clear_trash: NOW },
    ...extra,
  })

const editorOf = (app, id) => app.noteEl(id).querySelector('.note-editor')

// Notes come from storage, other tabs and the sync server: their html is data and never runs on the page.
describe('note html sanitizing', () => {
  it('drops scripts, handlers and script urls, and keeps the rest', async () => {
    const note = makeNote({
      msg:
        '<b>hi</b><script>alert(1)</script><img src="x" onerror="alert(2)">' +
        '<a href=" JaVa\tScRiPt:alert(3)" onclick="alert(4)">link</a><a href="https://ok.test/">ok</a>' +
        '<iframe src="https://evil.test/"></iframe><object data="x"></object>' +
        '<img src="data:image/png;base64,AAAA"><a href="data:text/html,<script>alert(5)</script>">d</a>' +
        '<div contenteditable="false" style="color: red">kept</div>',
    })
    const app = await boot([note])
    const editor = editorOf(app, note.id)

    expect(editor.querySelector('script,iframe,object')).toBeNull()
    for (const el of editor.querySelectorAll('*')) {
      expect([...el.attributes].filter((a) => a.name.startsWith('on'))).toEqual([])
    }
    const links = [...editor.querySelectorAll('a')]
    expect(links.map((a) => a.getAttribute('href'))).toEqual([null, 'https://ok.test/', null])
    // The data: image stays (the boot migration may have moved it to the store, as data-img).
    expect(editor.querySelectorAll('img')).toHaveLength(2)
    expect(editor.querySelector('b').textContent).toBe('hi')
    expect(editor.querySelector('div').getAttribute('contenteditable')).toBeNull()
    expect(editor.querySelector('div').getAttribute('style')).toBe('color: red')
  })

  it('note fields cannot inject markup into the note frame', async () => {
    const note = makeNote({ w: '1px"><img src=x onerror=alert(1)>' })
    const app = await boot([note])
    const dom = app.noteEl(note.id)

    expect(dom.querySelectorAll('img')).toHaveLength(0)
    expect(dom.querySelectorAll('.note-rainbow > div')).toHaveLength(3)
    expect(dom.querySelector('.note-remove').textContent).toBe('\u00d7')
  })

  it('a plain note is rendered as it is stored', async () => {
    const note = makeNote({ msg: 'line one<div>line <i>two</i></div>' })
    const app = await boot([note])

    expect(editorOf(app, note.id).innerHTML).toBe('line one<div>line <i>two</i></div>')
  })
})

describe('bookmark html', () => {
  it('escapes titles and leaves bookmarklets out', async () => {
    await bootApp({
      topSites: [
        { url: 'https://a.test/', title: '<img src=x onerror=alert(1)>A & B' },
        { url: 'javascript:alert(1)', title: 'bookmarklet' },
      ],
      bookmarkTree: [{ children: [{ title: 'Bookmarks bar', parentId: '0', children: [] }] }],
    })

    const titles = [...document.querySelectorAll('#bookmark_bar .title')].map((el) => el.textContent)
    expect(titles).toEqual(['<img src=x onerror=alert(1)>A & B'])
    expect(document.querySelector('#bookmark_bar .title img')).toBeNull()
  })
})
