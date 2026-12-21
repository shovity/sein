// The command palette (Ctrl/Cmd+P): one search over the bookmarks (the tree and Most visited), the notes of every
// workspace but the trash (in memory, see noter.loadAll), and the click menu's commands.
import logger from './core/logger'
import storage from './core/storage'
import menu from './menu'
import noter from './noter'

const TRASH = -1

// What the empty input shows.
const EMPTY_SITES = 10
const EMPTY_NOTES = 5
const EMPTY_COMMANDS = 3

const palette = { isOpen: false }

// Read on each open.
let sites = []

let rows = []
let selected = 0
let restoreTo = null

const ICON_NOTE =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" ' +
  'stroke-linejoin="round" aria-hidden="true"><path d="M5 3h10l4 4v14H5z"/><path d="M8 11h8M8 15h6"/></svg>'

const ICON_COMMAND =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" ' +
  'stroke-linejoin="round" aria-hidden="true"><path d="M5 7l5 5-5 5M12 18h7"/></svg>'

export const escapeHtml = (text) =>
  String(text).replace(
    /[&<>"']/g,
    (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]),
  )

const hostname = (url) => {
  try {
    return new URL(url).hostname
  } catch {
    return ''
  }
}

const BLOCKS = new Set(['DIV', 'P', 'LI', 'TR', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'PRE', 'BLOCKQUOTE'])

// The visible text of a note's html, with line breaks where <br> and blocks are. Tags and attributes are not text.
export const noteText = (msg) => {
  const template = document.createElement('template')
  template.innerHTML = msg || ''
  let text = ''

  const walk = (node) => {
    for (const child of node.childNodes) {
      if (child.nodeType === 3) {
        text += child.nodeValue
      } else if (child.nodeName === 'BR') {
        text += '\n'
      } else if (child.nodeType === 1) {
        const block = BLOCKS.has(child.nodeName)

        if (block && text && !text.endsWith('\n')) {
          text += '\n'
        }

        walk(child)

        if (block && !text.endsWith('\n')) {
          text += '\n'
        }
      }
    }
  }

  walk(template.content)
  return text.replace(/\u00a0/g, ' ')
}

const edited = (note) => note.editedAt ?? note.updatedAt ?? 0

// The notes that can be found: every workspace in memory but the trash, and only those with some text.
const searchableNotes = () =>
  noter.notes
    .filter((note) => note.workspace !== TRASH)
    .map((note) => {
      const text = noteText(note.msg)
      const lines = text
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
      return { note, text, title: lines[0] || '' }
    })
    .filter((item) => item.title)

const commands = () => {
  const count = storage.config?.number_of_workspace ?? 2

  return [
    { id: 'note_add', title: 'New note' },
    { id: 'sort', title: 'Sort notes' },
    { id: 'settings', title: 'Settings' },
    ...[...Array(count).keys()].map((n) => ({ id: `workspace:${n}`, title: `Workspace ${n}` })),
    { id: `workspace:${TRASH}`, title: 'Trash' },
    { id: 'wallpaper:1', title: 'Next wallpaper' },
    { id: 'wallpaper:-1', title: 'Previous wallpaper' },
    { id: 'backup', title: 'Backup' },
  ]
}

const favicon = (url) => `${chrome.runtime.getURL('/_favicon/')}?pageUrl=${encodeURIComponent(url)}&size=32`

const bookmarkRow = (site) => ({
  kind: 'bookmark',
  id: site.url,
  title: escapeHtml(site.title || site.url),
  sub: escapeHtml(hostname(site.url)),
  icon: `<img src="${escapeHtml(favicon(site.url))}" alt="">`,
})

const noteRow = ({ note, title }) => ({
  kind: 'note',
  id: String(note.id),
  title: escapeHtml(title),
  sub: `WS ${note.workspace}`,
  icon: ICON_NOTE,
})

const commandRow = (command) => ({
  kind: 'command',
  id: command.id,
  title: escapeHtml(command.title),
  sub: '',
  icon: ICON_COMMAND,
})

// The groups to show: [{ label, rows }].
const sections = () => {
  const recent = searchableNotes()
    .sort((a, b) => edited(b.note) - edited(a.note))
    .slice(0, EMPTY_NOTES)

  return [
    { label: 'Most visited', rows: sites.slice(0, EMPTY_SITES).map(bookmarkRow) },
    { label: 'Recent notes', rows: recent.map(noteRow) },
    { label: 'Commands', rows: commands().slice(0, EMPTY_COMMANDS).map(commandRow) },
  ]
}

const rowHtml = (row, index) => `
  <div class="palette-item${index === selected ? ' selected' : ''}" data-kind="${row.kind}"
    data-id="${escapeHtml(row.id)}" data-index="${index}">
    <span class="palette-icon">${row.icon}</span>
    <span class="palette-title">${row.title}</span>
    <span class="palette-sub">${row.sub}</span>
  </div>`

palette.render = () => {
  if (!palette.isOpen) {
    return
  }

  const shown = sections().filter((section) => section.rows.length)
  let html = ''
  rows = []

  for (const section of shown) {
    html += `<div class="palette-group">${section.label}</div>`

    for (const row of section.rows) {
      html += rowHtml(row, rows.length)
      rows.push(row)
    }
  }

  window.palette_list.innerHTML = html || '<div class="palette-empty">No results</div>'
}

const select = (index) => {
  if (!rows.length) {
    return
  }

  selected = (index + rows.length) % rows.length

  const items = window.palette_list.querySelectorAll('.palette-item')
  items.forEach((el, i) => el.classList.toggle('selected', i === selected))
  items[selected]?.scrollIntoView?.({ block: 'nearest' })
}

const readBookmarks = () => {
  const reads = [
    Promise.resolve(chrome.topSites.get()).then((tops) => {
      sites = tops || []
    }),
    noter.loadAll(),
  ]

  for (const read of reads) {
    read.catch((error) => logger.error('palette: could not be read', error)).then(() => palette.render())
  }
}

palette.open = () => {
  restoreTo = document.activeElement
  palette.isOpen = true

  if (menu.isOpen) {
    menu.close()
  }

  window.palette_input.value = ''
  selected = 0
  window.palette.classList.add('open')
  window.palette_input.focus()

  palette.render()
  readBookmarks()
}

palette.close = ({ restoreFocus = true } = {}) => {
  palette.isOpen = false
  window.palette.classList.remove('open')
  window.palette_input.blur()

  if (restoreFocus && restoreTo?.isConnected) {
    restoreTo.focus()
  }

  restoreTo = null
}

window.addEventListener(
  'keydown',
  (domEvent) => {
    const { key, ctrlKey, metaKey, shiftKey, altKey } = domEvent

    if ((ctrlKey || metaKey) && !shiftKey && !altKey && key.toLowerCase() === 'p') {
      domEvent.preventDefault()
      domEvent.stopPropagation()
      palette.isOpen ? palette.close() : palette.open()
      return
    }

    if (!palette.isOpen) {
      return
    }

    if (key === 'Escape') {
      domEvent.preventDefault()
      palette.close()
    } else if (key === 'ArrowDown' || key === 'ArrowUp') {
      domEvent.preventDefault()
      select(selected + (key === 'ArrowDown' ? 1 : -1))
    }
  },
  true,
)

window.palette_input.addEventListener('input', () => {
  selected = 0
  palette.render()
})

document.addEventListener('click', ({ target }) => {
  if (palette.isOpen && !window.palette_box.contains(target)) {
    palette.close()
  }
})

export default palette
