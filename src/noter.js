import storage from './core/storage'
import logger from './core/logger'
import event from './core/event'
import util from './core/util'
import modal from './modal'

const TRASH = -1
const DAY = 864e5
const TRASH_TTL = 30 * DAY
const CLEAR_TRASH_COOLDOWN = 8e7

// Gap kept between notes by sort, also the step of its position search: must be > 0.
const SPACING = 10

// Size of the bottom-right corner of an editor that starts a resize.
const RESIZE_HANDLE = 15

const noter = {
  pull_cooldown: 10000,

  call: {
    move: util.raf(),
    sync: util.throttle(),
    push: util.debounce(1000),
  },

  version: null,
  eqCodeReady: null,
  notes: [],
}

const currentWorkspace = () => +storage.workspace || 0

// Ids are strings in notes and in the DOM; `==` also matches one given as a number.
const findIndex = (id) => noter.notes.findIndex((note) => note.id == id)
const findNote = (id) => noter.notes.find((note) => note.id == id)
const noteElement = (id) => document.getElementById(`noteid_${id}`)

// storage.config.sync_url is `<url>#<secret>`.
const syncTarget = () => {
  const [url, secret] = storage.config.sync_url.split('#')
  return { url, secret }
}

noter.fetch = async () => {
  const local = await chrome.storage.local.get(['notes', 'version'])

  noter.notes = local.notes || []
  noter.version = local.version
  noter.render()
}

noter.save = () => {
  const version = Date.now()

  chrome.storage.local.set({ notes: noter.notes, version })

  noter.version = version
  noter.call.push.execute(noter.push)

  logger.debug('noter: Noter save:', noter.notes)
}

noter.createObject = (note) => ({
  msg: '',
  x: Math.floor(Math.random() * (holder.w_w - 500)),
  y: Math.floor(Math.random() * (holder.w_h - 250)),
  w: 300,
  h: 100,
  workspace: storage.workspace || 0,
  status: 'default',
  ...note,
})

noter.createElement = (note) => {
  const dom = document.createElement('div')

  dom.id = `noteid_${note.id}`
  dom.style.transform = `translate(${note.x}px, ${note.y}px)`
  dom.setAttribute('note-status', note.status || 'default')

  dom.innerHTML = `
    <div class="note-controls" note-move-id="${note.id}">
        <div class="note-remove" click-emit="note_remove:${note.id}">&times;</div>
    </div>
    <div class="note-rainbow">
        <div click-emit="note_mark:${note.id},primary"></div>
        <div click-emit="note_mark:${note.id},success"></div>
        <div click-emit="note_mark:${note.id},danger"></div>
    </div>
    <div class="note-editor"
        contenteditable="true"
        spellcheck="false"
        note-editor-id="${note.id}"
        style="width:${note.w}px;height:${note.h - 20}px"
    >${note.msg}</div>`

  noter.handleHashtag(dom)

  return dom
}

// Add a new note: give it an id, keep it and show it.
noter.add = (note) => {
  note.id = Date.now().toString()
  note.updatedAt = Date.now()
  noter.notes.push(note)

  window.note_box.appendChild(noter.createElement(note))
}

// Show the notes of the current workspace, built off-document and swapped in at once.
noter.render = () => {
  const workspace = currentWorkspace()
  const fragment = document.createDocumentFragment()

  for (const note of noter.notes) {
    if (note.workspace === workspace) {
      fragment.appendChild(noter.createElement(note))
    }
  }

  window.note_box.replaceChildren(fragment)

  logger.debug('noter: Render note', noter.notes)
}

// Replace the text expansion codes (holder.code_tables) in an editor, keeping the caret in place.
noter.handleEqcode = (editor) => {
  const sel = window.getSelection()
  const marker = document.createElement('span')
  marker.id = 'caret-marker'
  marker.appendChild(document.createTextNode('​'))
  sel.getRangeAt(0).insertNode(marker)

  const string = editor.innerHTML

  // Each match is applied to the original text, so when several codes match, the last one wins.
  for (const { code, value } of holder.code_tables) {
    const regex = new RegExp(code)
    const result = string.match(regex)

    if (result) {
      const codeValue = result.slice(1).reduce((text, group) => text.replace('$', group), value)
      editor.innerHTML = string.replace(regex, codeValue)
    }
  }

  const newMarker = document.getElementById('caret-marker')

  if (newMarker) {
    const range = document.createRange()
    range.setStartAfter(newMarker)
    range.collapse(true)
    newMarker.remove()
    sel.removeAllRanges()
    sel.addRange(range)
  }
}

// A #mono hashtag near the start of a note switches it to a monospace font.
noter.handleHashtag = (dom) => {
  const head = dom.querySelector('.note-editor').innerHTML.slice(0, 256)
  const hashtags = head.match(/#[a-z0-9_]{1,12}/gi) || []

  dom.className = hashtags.includes('#mono') ? 'note note-ffm' : 'note'
}

// Delete an empty note (or one in the trash); move any other note to the trash.
noter.remove = (id) => {
  const index = findIndex(id)
  const note = noter.notes[index]

  if (storage.workspace === TRASH || !note.msg.replace(/(<br>)| /g, '')) {
    noter.notes.splice(index, 1)
  } else {
    note.workspace = TRASH
    note.removeAt = Date.now()
    note.updatedAt = Date.now()
  }

  noteElement(id).remove()

  noter.save()
}

noter.mark = (id, status) => {
  const note = findNote(id)

  note.status = note.status === status ? 'default' : status

  noteElement(id).setAttribute('note-status', note.status)
  noter.save()
}

noter.handleOnChange = ({ target, key }) => {
  const id = target.getAttribute('note-editor-id')

  if (!id) {
    return
  }

  const note = findNote(id)

  if (note.msg === target.innerHTML) {
    return
  }

  noter.handleHashtag(target.parentElement)

  // A code is expanded on every second `=` typed.
  if (key === '=') {
    if (noter.eqCodeReady) {
      noter.handleEqcode(target)
    }

    noter.eqCodeReady = !noter.eqCodeReady
  }

  note.msg = target.innerHTML
  note.updatedAt = Date.now()

  noter.save()
}

noter.pull = async () => {
  if (!storage.config.sync_url) {
    return
  }

  const pullDate = storage.pull_date

  if (pullDate > Date.now() - noter.pull_cooldown) {
    return
  }

  const { url, secret } = syncTarget()
  const now = Date.now()

  // Notes changed here since the last pull: the server leaves out its copy if it is the same version.
  const exclude = noter.notes
    .filter((note) => note.updatedAt >= +pullDate)
    .map((note) => `${note.id}:${note.updatedAt}`)
    .join(',')

  const response = await fetch(`${url}?date=${pullDate || 0}&exclude=${exclude}`, {
    method: 'GET',
    headers: { 'X-Secret': secret },
  })

  const { data } = await response.json()

  if (data?.length) {
    const map = {}
    let changed = false

    for (const note of noter.notes) {
      map[note.id] = note
    }

    // Keep the newest of each note.
    for (const { raw: note } of data) {
      if (!map[note.id]?.updatedAt || map[note.id].updatedAt < note.updatedAt) {
        map[note.id] = note
        changed = true
      }
    }

    if (changed) {
      noter.notes = Object.values(map)
      noter.render()
      noter.save()
    }
  }

  storage.pull_date = now
}

noter.push = async () => {
  if (!storage.config.sync_url) {
    return
  }

  const pushDate = +storage.push_date || 0
  const notes = noter.notes.filter((note) => +note.updatedAt > pushDate && note.msg)
  const now = Date.now()
  const { url, secret } = syncTarget()

  if (notes.length) {
    await fetch(url, {
      method: 'POST',
      body: JSON.stringify({ notes }),
      headers: {
        'Content-Type': 'application/json',
        'X-Secret': secret,
      },
    })
  }

  storage.push_date = now
}

// Purge notes that have been in the trash for over TRASH_TTL, at most once per CLEAR_TRASH_COOLDOWN.
noter.clearTrash = () => {
  const now = Date.now()

  if (storage.last_clear_trash > now - CLEAR_TRASH_COOLDOWN) {
    return
  }

  storage.last_clear_trash = now

  noter.notes = noter.notes.filter((note) => note.workspace !== TRASH || note.removeAt > now - TRASH_TTL)

  noter.save()
}

/**
 * Sort helpers
 * ============
 */

const overlaps = (a, b) =>
  a.x < b.x + b.w + SPACING && a.x + a.w + SPACING > b.x && a.y < b.y + b.h + SPACING && a.y + a.h + SPACING > b.y

// How far right `note` must move to clear the placed notes it overlaps (it may still overlap others).
const overlapShift = (note, placed) => {
  let shift = 0

  for (const other of placed) {
    if (overlaps(note, other)) {
      shift = Math.max(shift, other.x + other.w + SPACING - note.x)
    }
  }

  return shift
}

// First free position on the SPACING grid, scanning rows top to bottom, each row left to right.
// Leaves `note` there and returns true, or returns false.
const findFreePosition = (note, placed, screenWidth, screenHeight) => {
  for (let y = SPACING; y <= screenHeight - note.h; y += SPACING) {
    let x = SPACING

    while (x <= screenWidth - note.w) {
      note.x = x
      note.y = y

      // Every grid x left of the right edge (plus gap) of an overlapping note overlaps it as well, so the scan
      // jumps to the first grid x past it: the same result as testing each grid x, with far fewer tests.
      let skipTo = 0

      for (const other of placed) {
        if (overlaps(note, other)) {
          skipTo = Math.max(skipTo, other.x + other.w + SPACING)
        }
      }

      if (!skipTo) {
        return true
      }

      x = SPACING + Math.ceil((skipTo - SPACING) / SPACING) * SPACING
    }
  }

  return false
}

// Pack the current workspace's notes into the screen: columns from left to right, tallest notes first.
noter.sort = (screenWidth, screenHeight) => {
  const workspace = currentWorkspace()
  const unplaced = noter.notes.filter((note) => note.workspace === workspace).sort((a, b) => b.h - a.h)

  if (!unplaced.length) {
    return
  }

  screenWidth ||= holder.w_w - 50
  screenHeight ||= holder.w_h

  const placed = []
  let currentX = SPACING
  let currentY = SPACING

  const place = (index) => {
    placed.push(unplaced.splice(index, 1)[0])
  }

  while (unplaced.length) {
    // Below the last note of the current column, the tallest note that fits. A note pushed right by an
    // overlap must still fit the screen width.
    const index = unplaced.findIndex((note) => {
      if (currentY + note.h + SPACING > screenHeight) {
        return false
      }

      note.x = currentX
      note.y = currentY

      const shift = overlapShift(note, placed)
      note.x += shift

      return shift === 0 || note.x + note.w <= screenWidth
    })

    if (index !== -1) {
      currentY += unplaced[index].h + SPACING
      place(index)
      continue
    }

    // The column is full: start a new one at the first free position for the tallest remaining note.
    const note = unplaced[0]
    let found = findFreePosition(note, placed, screenWidth, screenHeight)

    if (!found) {
      note.x = SPACING
      note.y = SPACING

      const shift = overlapShift(note, placed)

      if (shift > 0 && note.x + shift + note.w <= screenWidth) {
        note.x += shift
        found = true
      }
    }

    if (found) {
      currentX = note.x
      currentY = note.y + note.h + SPACING
    } else {
      note.x = Math.floor(Math.random() * (screenWidth - note.w - SPACING)) + SPACING
      note.y = Math.floor(Math.random() * (screenHeight - note.h - SPACING)) + SPACING
      currentX = SPACING
    }

    place(0)
  }

  const now = Date.now()

  for (const note of placed) {
    note.updatedAt = now
  }

  noter.render()
  noter.save()

  logger.debug('noter: Sorted notes using column-based packing algorithm with overlap shifting')
}

/**
 * Boot
 * ====
 */

// Drag a note by its top bar; resize it from the bottom-right corner of its editor.
const bootDrag = () => {
  const state = {
    resize: false,
    move: false,
    deltaX: 0,
    deltaY: 0,
  }

  window.note_box.addEventListener('mousedown', (event) => {
    // Right button
    if (event.which === 3) {
      return
    }

    const { target, clientX, clientY } = event
    const editorId = target.getAttribute('note-editor-id')
    const moveId = target.getAttribute('note-move-id')

    if (editorId !== null) {
      const note = findNote(editorId)

      if (note.x + note.w - clientX < RESIZE_HANDLE && note.y + note.h - clientY < RESIZE_HANDLE) {
        state.resize = editorId
      }
    }

    if (moveId !== null) {
      const note = findNote(moveId)

      document.body.style.userSelect = 'none'
      state.deltaX = clientX - note.x
      state.deltaY = clientY - note.y
      state.move = moveId
    }
  })

  window.addEventListener('mousemove', (event) => {
    if (state.move === false) {
      return
    }

    event.preventDefault()

    noter.call.move.execute(() => {
      const dom = noteElement(state.move)

      if (dom) {
        const x = Math.min(holder.w_w - 20, Math.max(event.clientX - state.deltaX, 0))
        const y = Math.min(holder.w_h - 20, Math.max(event.clientY - state.deltaY, 0))
        dom.style.transform = `translate(${x}px, ${y}px)`
      }
    })
  })

  window.addEventListener('mouseup', (event) => {
    document.body.style.userSelect = ''

    if (state.move !== false) {
      const note = findNote(state.move)

      if (note) {
        note.x = Math.max(0, Math.min(holder.w_w, event.clientX - state.deltaX))
        note.y = Math.max(0, Math.min(holder.w_h, event.clientY - state.deltaY))
        note.updatedAt = Date.now()
      }

      state.move = false
      noter.save()
    } else if (state.resize !== false) {
      const note = findNote(state.resize)

      if (note) {
        const dom = noteElement(state.resize)
        note.w = dom.offsetWidth
        note.h = dom.offsetHeight
        note.updatedAt = Date.now()
      }

      state.resize = false
      noter.save()
    }
  })
}

// Click the sort button to pack into the screen, or hold and drag it to pack into the area up to the mouse.
const bootSortButton = () => {
  const caller = util.throttle(100)
  let dragging = false
  let x = 0
  let y = 0

  window.btn_sort_note.addEventListener('mousedown', (event) => {
    dragging = true
    x = event.clientX
    y = event.clientY

    caller.execute(() => noter.sort())
  })

  window.addEventListener('mousemove', (event) => {
    if (!event.buttons || !dragging) {
      return
    }

    if (Math.abs(event.clientX - x) < 5 && Math.abs(event.clientY - y) < 5) {
      return
    }

    x = event.clientX
    y = event.clientY

    caller.execute(() => noter.sort(x, y + 100))
  })

  window.addEventListener('mouseup', () => {
    dragging = false
  })
}

noter.boot = () => {
  event.on('note_remove', (id) => noter.remove(id))

  event.on('note_mark', (mark) => {
    const [id, status] = mark.split(',')
    noter.mark(id, status)
  })

  event.on('noter_add', () => {
    noter.add(noter.createObject())
    noter.save()
  })

  // 0 -> 1 -> ... -> number_of_workspace - 1 -> trash -> 0
  event.on('noter_switch_workspace', () => {
    const current = currentWorkspace()
    const workspace = current > storage.config.number_of_workspace - 2 ? TRASH : current + 1

    window.btn_switch_workspace.innerHTML = workspace === TRASH ? '🗑️' : workspace
    storage.workspace = workspace

    noter.save()
    noter.render()
  })

  bootDrag()
  bootSortButton()

  window.note_box.addEventListener('keyup', noter.handleOnChange)
  window.note_box.addEventListener('paste', noter.handleOnChange)

  window.note_box.addEventListener('click', ({ target }) => {
    if (target.tagName === 'IMG') {
      modal.show(`<img src="${target.src}" style="max-width: calc(100vw - 50px)">`)
    }
  })

  // Another tab saved newer notes.
  chrome.storage.onChanged.addListener((change, namespace) => {
    if (namespace !== 'local') {
      return
    }

    noter.call.sync.execute(() => {
      if (change.notes && change.version?.newValue > noter.version) {
        noter.notes = change.notes.newValue
        noter.render()
      }
    })
  })

  noter.fetch().then(async () => {
    noter.clearTrash()
    await noter.push()
    await noter.pull()
  })
}

export default noter
