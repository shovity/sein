// The command palette (Ctrl/Cmd+P): one search over the bookmarks (the tree and Most visited), the notes of every
// workspace but the trash (in memory, see noter.loadAll), and the click menu's commands.
import event from './core/event'
import logger from './core/logger'
import storage from './core/storage'
import { match, normalize, highlight, prepare } from './core/match'
import menu from './menu'
import noter from './noter'

const TRASH = -1

// What the empty input shows at least; a taller window shows more (see emptyCounts).
const EMPTY_SITES = 10
const EMPTY_NOTES = 5
const EMPTY_COMMANDS = 3

// The share of the rows past the commands that goes to Most visited when the window is taller.
const SITES_SHARE = 0.6

// Heights in the list (px, see #palette in index.css): a row, a group heading, and what is not the list (the space
// kept above and below the box, the input, the footer, the list's padding).
const ROW_HEIGHT = 34
const GROUP_HEIGHT = 27
const FRAME_HEIGHT = 240

// How many rows fit in the list with `groups` headings, in the window as it is now.
const rowsThatFit = (groups) =>
  Math.floor((document.documentElement.clientHeight - FRAME_HEIGHT - groups * GROUP_HEIGHT) / ROW_HEIGHT)

// The empty input: Most visited and Recent notes share the rows past the commands, Most visited about 60%, the notes
// taking what it does not fill; never fewer than the minimums.
const emptyCounts = (siteCount) => {
  const rest = rowsThatFit(3) - EMPTY_COMMANDS
  const sitesShown = Math.min(siteCount, Math.max(EMPTY_SITES, Math.ceil(rest * SITES_SHARE)))

  return { sites: sitesShown, notes: Math.max(EMPTY_NOTES, rest - sitesShown), commands: EMPTY_COMMANDS }
}

const palette = { isOpen: false }

// Read on each open.
let sites = []
let bookmarks = []

let rows = []
let selected = 0
let restoreTo = null
let restoreCaret = null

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

// What a note is searched by, kept while its html stays the same: parsing and normalizing every note on every
// keystroke would be slow with many notes.
const noteCache = new Map()

const searchable = (note) => {
  const cached = noteCache.get(note.id)

  if (cached?.msg === note.msg) {
    return cached.item
  }

  const text = noteText(note.msg)
  const title =
    text
      .split('\n')
      .map((line) => line.trim())
      .find(Boolean) || ''
  const item = { text, title, preparedTitle: prepare(title), preparedText: prepare(text) }

  noteCache.set(note.id, { msg: note.msg, item })
  return item
}

// The notes that can be found: every workspace in memory but the trash, and only those with some text.
const searchableNotes = () =>
  noter.notes
    .filter((note) => note.workspace !== TRASH)
    .map((note) => ({ note, ...searchable(note) }))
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

// The title as html, the match highlighted when it is in the title (the first field).
const title = (text, found) => highlight(text, found?.field === 0 ? found.ranges : [], escapeHtml)

// Characters kept before a match in the body, when its line is cut.
const SNIPPET_LEAD = 24

// The line of a note's text where the match is, as html with the match highlighted; cut before the match when long.
const snippet = (text, ranges) => {
  const [start] = ranges[0]
  const lineStart = text.lastIndexOf('\n', start - 1) + 1
  const lineEnd = text.indexOf('\n', start) < 0 ? text.length : text.indexOf('\n', start)
  let from = lineStart

  while (from < start && /\s/.test(text[from])) {
    from++
  }

  const cut = start - from > SNIPPET_LEAD
  const at = cut ? start - SNIPPET_LEAD : from
  const line = text.slice(at, lineEnd).trimEnd()
  const shifted = ranges.filter(([s, e]) => s >= at && e <= at + line.length).map(([s, e]) => [s - at, e - at])

  return (cut ? '…' : '') + highlight(line, shifted, escapeHtml)
}

const bookmarkRow = (site, found) => ({
  kind: 'bookmark',
  id: site.url,
  title: title(site.title || site.url, found),
  sub: escapeHtml(hostname(site.url)),
  icon: `<img src="${escapeHtml(favicon(site.url))}" alt="">`,
})

const noteRow = ({ note, title: text, text: body }, found) => ({
  kind: 'note',
  id: String(note.id),
  title: title(text, found),
  snippet: found?.field === 1 ? snippet(body, found.ranges) : '',
  sub: `WS ${note.workspace}`,
  icon: ICON_NOTE,
})

const commandRow = (command, found) => ({
  kind: 'command',
  id: command.id,
  title: title(command.title, found),
  sub: '',
  icon: ICON_COMMAND,
})

const KINDS = ['bookmark', 'note', 'command']
const LABELS = { bookmark: 'Bookmarks', note: 'Notes', command: 'Commands' }
const PLURAL = { bookmark: 'bookmarks', note: 'notes', command: 'commands' }

// Rows shown while searching: what fits (up to 3 headings and 2 `+N more` rows), never fewer than TOTAL; and the
// least a group with results keeps of them.
const TOTAL = 12
const MIN = 2

const resultRows = () => Math.max(TOTAL, rowsThatFit(3) - 2)

// Groups opened in full through their `+N more` row, until the query changes.
let expanded = new Set()

// The bookmarks, tree first, then the Most visited sites not in it.
const allBookmarks = () => {
  const seen = new Set(bookmarks.map((site) => site.url))
  return [...bookmarks, ...sites.filter((site) => !seen.has(site.url))]
}

// An item's best match over its fields: [text, weight, loose]. The title (the first field) is highlighted.
const best = (query, fields) => {
  let found = null

  fields.forEach(([text, weight, loose], i) => {
    const result = match(query, text, loose)

    if (result && (!found || result.score * weight > found.score)) {
      found = { score: result.score * weight, field: i, ranges: result.ranges }
    }
  })

  return found
}

const sortFound = (list) => list.sort((a, b) => b.found.score - a.found.score || b.order - a.order)

// The matches of each kind, best first: { bookmark: [{ row, found, order }], ... }.
const find = (query) => {
  const bookmarkHits = allBookmarks()
    .map((site) => ({
      site,
      found: best(query, [
        [site.title, 1, true],
        [site.url, 0.5, false],
      ]),
    }))
    .filter((hit) => hit.found)
    .map(({ site, found }) => ({ row: bookmarkRow(site, found), found, order: 0 }))

  const noteHits = searchableNotes()
    .map((item) => ({
      item,
      found: best(query, [
        [item.preparedTitle, 1, true],
        [item.preparedText, 0.7, false],
      ]),
    }))
    .filter((hit) => hit.found)
    .map(({ item, found }) => ({ row: noteRow(item, found), found, order: edited(item.note) }))

  const commandHits = commands()
    .map((command) => ({ command, found: best(query, [[command.title, 1, true]]) }))
    .filter((hit) => hit.found)
    .map(({ command, found }) => ({ row: commandRow(command, found), found, order: 0 }))

  return { bookmark: sortFound(bookmarkHits), note: sortFound(noteHits), command: sortFound(commandHits) }
}

// How many rows each group shows: the resultRows() best over all groups, each group with results keeping at least MIN (or
// all it has) by taking from the largest.
const allocate = (found) => {
  const all = KINDS.flatMap((kind) => found[kind].map((hit) => ({ kind, score: hit.found.score })))
  const counts = Object.fromEntries(KINDS.map((kind) => [kind, 0]))

  all
    .sort((a, b) => b.score - a.score)
    .slice(0, resultRows())
    .forEach(({ kind }) => counts[kind]++)

  for (const kind of KINDS) {
    const want = Math.min(MIN, found[kind].length)

    while (counts[kind] < want) {
      const donor = KINDS.filter((k) => counts[k] > MIN).sort((a, b) => counts[b] - counts[a])[0]

      if (!donor) {
        break
      }

      counts[donor]--
      counts[kind]++
    }
  }

  return counts
}

const moreRow = (kind, count) => ({
  kind: 'more',
  id: kind,
  title: `+${count} more ${PLURAL[kind]}`,
  sub: '',
  icon: '',
})

// The groups to show: [{ label, rows }].
const sections = () => {
  const text = window.palette_input.value.trim()

  if (!text) {
    const counts = emptyCounts(sites.length)
    const recent = searchableNotes()
      .sort((a, b) => edited(b.note) - edited(a.note))
      .slice(0, counts.notes)

    return [
      { label: 'Most visited', rows: sites.slice(0, counts.sites).map((site) => bookmarkRow(site)) },
      { label: 'Recent notes', rows: recent.map((item) => noteRow(item)) },
      {
        label: 'Commands',
        rows: commands()
          .slice(0, counts.commands)
          .map((command) => commandRow(command)),
      },
    ]
  }

  // `>`: the commands only, all that match (all of them for `>` alone).
  if (text.startsWith('>')) {
    const query = normalize(text.slice(1).trim())
    const rows = query ? find(query).command.map((hit) => hit.row) : commands().map((command) => commandRow(command))

    return [{ label: LABELS.command, rows }]
  }

  const found = find(normalize(text))
  const counts = allocate(found)

  return KINDS.map((kind) => {
    const shown = expanded.has(kind) ? found[kind].length : counts[kind]
    const rows = found[kind].slice(0, shown).map((hit) => hit.row)

    if (found[kind].length > shown) {
      rows.push(moreRow(kind, found[kind].length - shown))
    }

    return { label: LABELS[kind], rows }
  })
}

const rowHtml = (row, index) => `
  <div class="palette-item${index === selected ? ' selected' : ''}" data-kind="${row.kind}"
    data-id="${escapeHtml(row.id)}" data-index="${index}">
    <span class="palette-icon">${row.icon}</span>
    <span class="palette-title">${row.title}</span>
    ${row.snippet ? `<span class="palette-snippet">${row.snippet}</span>` : ''}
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

  selected = Math.min(selected, Math.max(0, rows.length - 1))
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

// The commands, by id (see commands()).
const runCommand = async (id) => {
  const [name, arg] = id.split(':')

  if (name === 'note_add') {
    // In the middle of the screen, ready to type.
    const note = noter.createObject()
    note.x = Math.max(0, Math.floor((holder.w_w - note.w) / 2))
    note.y = Math.max(0, Math.floor((holder.w_h - note.h) / 2))
    noter.add(note)
    noter.save()
    document.querySelector(`[note-editor-id="${note.id}"]`)?.focus()
  } else if (name === 'sort') {
    noter.sort()
  } else if (name === 'settings') {
    event.emit('setting_open')
  } else if (name === 'workspace') {
    await noter.switchWorkspace(Number(arg))
  } else if (name === 'wallpaper') {
    event.emit('menu_wallpaper', arg)
  } else if (name === 'backup') {
    event.emit('setting_backup')
  }
}

// Run a row. `+N more` opens its group in full, on its first row not shown before; anything else closes the palette
// first. A bookmark opens here, or with `newTab` in a background tab.
const activate = async (row, { newTab = false } = {}) => {
  if (!row) {
    return
  }

  if (row.kind === 'more') {
    const index = rows.indexOf(row)
    expanded.add(row.id)
    palette.render()
    select(index)
    return
  }

  palette.close({ restoreFocus: row.kind === 'bookmark' })

  try {
    if (row.kind === 'bookmark') {
      await (newTab ? chrome.tabs.create({ url: row.id, active: false }) : chrome.tabs.update({ url: row.id }))
    } else if (row.kind === 'note') {
      await noter.reveal(row.id)
    } else if (row.kind === 'command') {
      await runCommand(row.id)
    }
  } catch (error) {
    logger.error(`palette: ${row.kind} ${row.id} failed`, error)
  }
}

// The bookmark tree, flattened: links only (folders are walked, `javascript:` links cannot run here).
const flatten = (nodes, out = []) => {
  for (const node of nodes || []) {
    if (node.url && !/^javascript:/i.test(node.url)) {
      out.push({ url: node.url, title: node.title || '' })
    }

    flatten(node.children, out)
  }

  return out
}

const readBookmarks = () => {
  const reads = [
    Promise.resolve(chrome.topSites.get()).then((tops) => {
      sites = tops || []
    }),
    Promise.resolve(chrome.bookmarks.getTree()).then((tree) => {
      bookmarks = flatten(tree)
    }),
    noter.loadAll(),
  ]

  for (const read of reads) {
    read.catch((error) => logger.error('palette: could not be read', error)).then(() => palette.render())
  }
}

// Where the caret was, when it was in the element that had the focus (a note): focusing that element again does not
// bring it back.
const caretIn = (el) => {
  const selection = window.getSelection()

  if (el?.getAttribute?.('contenteditable') !== 'true' || !selection.rangeCount) {
    return null
  }

  const range = selection.getRangeAt(0)
  return el.contains(range.startContainer) ? range.cloneRange() : null
}

palette.open = () => {
  restoreTo = document.activeElement
  restoreCaret = caretIn(restoreTo)
  noteCache.clear()
  palette.isOpen = true

  if (menu.isOpen) {
    menu.close()
  }

  // Above the settings panel would still leave it open under the palette.
  event.emit('setting_close')

  window.palette_input.value = ''
  selected = 0
  expanded = new Set()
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

    if (restoreCaret) {
      const selection = window.getSelection()
      selection.removeAllRanges()
      selection.addRange(restoreCaret)
    }
  }

  restoreTo = null
  restoreCaret = null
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

    // A key that ends an IME composition belongs to it.
    if (!palette.isOpen || domEvent.isComposing || domEvent.keyCode === 229) {
      return
    }

    if (key === 'Escape') {
      domEvent.preventDefault()
      palette.close()
    } else if (key === 'ArrowDown' || key === 'ArrowUp') {
      domEvent.preventDefault()
      select(selected + (key === 'ArrowDown' ? 1 : -1))
    } else if (key === 'Enter') {
      domEvent.preventDefault()
      activate(rows[selected], { newTab: ctrlKey || metaKey })
    }
  },
  true,
)

window.palette_input.addEventListener('input', () => {
  selected = 0
  expanded = new Set()
  palette.render()
})

// A row runs on click: Ctrl/Cmd+click or a middle click opens a bookmark in a new tab.
const onRowClick = (domEvent) => {
  const el = domEvent.target.closest?.('.palette-item')

  if (!el || (domEvent.type === 'auxclick' && domEvent.button !== 1)) {
    return
  }

  domEvent.preventDefault()
  const newTab = domEvent.ctrlKey || domEvent.metaKey || domEvent.button === 1
  activate(rows[Number(el.dataset.index)], { newTab })
}

window.palette_list.addEventListener('click', onRowClick)
window.palette_list.addEventListener('auxclick', onRowClick)

document.addEventListener('click', ({ target }) => {
  // A row the click re-rendered (+N more) is no longer in the page, but the click was inside.
  if (palette.isOpen && target.isConnected && !window.palette_box.contains(target)) {
    palette.close()
  }
})

export default palette
