// The settings panel: a modal in the style of the command palette. Its rows are declared in settingItems.js; this file
// draws them, runs the keyboard, and holds the wallpaper grid, the raw config and backup / restore.
import storage from './core/storage'
import event from './core/event'
import noter, { LEGACY_MIGRATED } from './noter'
import wallpaper from './wallpaper'
import media from './core/media'
import images from './core/images'
import logger from './core/logger'
import fitImage, {
  targetSize,
  pageZoom,
  isValidSize,
  canFitBlob,
  fitKey,
  keepsOriginal,
  FIT_KEPT,
  FIT_FAILED,
} from './core/fitImage'
import { blobToDataUrl, dataUrlToBlob } from './core/dataUrl'
import sections, { LOG_LEVELS } from './settingItems'

const SLOTS = 12

// An empty slot the user can fill (see wallpaper.js).
const PLACEHOLDER_URL = 'img/placeholder.png'

// localStorage keys of the notes index (rebuilt from the notes on the boot after a restore): never backed up or restored.
const INDEX_PREFIX = 'i:'
const notIndex = ([key]) => !key.startsWith(INDEX_PREFIX)

const setting = {
  isOpen: false,
}

// Ask for a file, read it with reader[readAs] (readAsText), then call onLoad(file, result).
// With readAs null the file is handed over unread: onLoad(file).
const pickFile = (readAs, onLoad) => {
  const input = document.createElement('input')
  input.type = 'file'

  input.addEventListener(
    'change',
    () => {
      const file = input.files[0]

      if (!readAs) {
        return onLoad(file)
      }

      const reader = new FileReader()

      reader.addEventListener('load', () => onLoad(file, reader.result))
      reader[readAs](file)
    },
    { once: true },
  )

  input.click()
}

// An element: `class`, `text` and `html` are set as such, other attributes with setAttribute (skipped when null or
// false); children are nodes or strings.
const h = (tag, attributes = {}, ...children) => {
  const el = document.createElement(tag)

  for (const [name, value] of Object.entries(attributes)) {
    if (value === null || value === undefined || value === false) {
      continue
    }

    if (name === 'class') {
      el.className = value
    } else if (name === 'text') {
      el.textContent = value
    } else if (name === 'html') {
      el.innerHTML = value
    } else {
      el.setAttribute(name, value === true ? '' : value)
    }
  }

  el.append(...children)

  return el
}

// ---------------------------------------------------------------------------------------------------------------------
// Rows

// Per row element: `step(delta, target)` for ←/→ and `enter(target)` for Enter / Space.
const behaviors = new WeakMap()

// Per row key: `value()`, the control as it is now, and `update({ values })`, which shows the stored state again (its
// hint, and with `values` also its value).
const controls = new Map()

const controlValues = { value: (key) => controls.get(key)?.value() }

const read = (row) => (row.get ? row.get() : storage.config?.[row.key])

const hintOf = (row) => (typeof row.hint === 'function' ? row.hint() : row.hint)

const refresh = ({ values = false } = {}) => {
  for (const control of controls.values()) {
    control.update({ values })
  }
}

const write = (row, value) => {
  if (row.set) {
    row.set(value, controlValues)
  } else {
    storage.config = { ...storage.config, [row.key]: value }
  }

  refresh()
}

// The icon, label and hint of a row; `update` shows the hint again.
const rowFrame = (row) => {
  const el = h('div', { 'class': `setting-row setting-${row.type}`, 'tabindex': '0', 'data-key': row.key })
  const hint = h('small')
  const showHint = () => {
    const text = hintOf(row)
    hint.textContent = text || ''
    hint.hidden = !text
  }

  if (row.icon) {
    el.append(h('span', { class: 'setting-icon', html: row.icon }))
  }

  el.append(h('span', { class: 'setting-text' }, h('span', { class: 'setting-label', text: row.label }), hint))
  showHint()

  return { el, showHint }
}

const textRow = (row) => {
  const { el, showHint } = rowFrame(row)
  const secret = row.type === 'secret'
  const input = h('input', {
    'class': 'setting-input',
    'type': secret ? 'password' : 'text',
    'autocomplete': 'off',
    'spellcheck': 'false',
    'placeholder': row.placeholder,
    'aria-label': row.label,
  })
  const field = h('span', { class: 'setting-field' }, input)
  const show = () => (input.value = read(row) ?? '')

  show()
  input.addEventListener('change', () => write(row, input.value))
  input.addEventListener('keydown', (domEvent) => {
    if (domEvent.key === 'Enter' && !domEvent.isComposing) {
      domEvent.preventDefault()
      // Leaving the input saves it (change).
      el.focus()
    }
  })

  if (secret) {
    const toggle = h('button', { type: 'button', class: 'setting-reveal', text: 'show' })

    toggle.addEventListener('click', () => {
      input.type = input.type === 'password' ? 'text' : 'password'
      toggle.textContent = input.type === 'password' ? 'show' : 'hide'
    })
    field.append(toggle)
  }

  el.append(field)
  behaviors.set(el, { enter: () => input.focus() })
  controls.set(row.key, {
    value: () => input.value,
    update: ({ values }) => {
      showHint()

      if (values) {
        show()
      }
    },
  })

  return el
}

const selectRow = (row) => {
  const { el, showHint } = rowFrame(row)
  const buttons = row.options.map((option) => h('button', { type: 'button', role: 'radio', text: option }))
  const show = () => {
    const value = read(row)

    row.options.forEach((option, index) => {
      buttons[index].classList.toggle('on', option === value)
      buttons[index].setAttribute('aria-checked', String(option === value))
    })
  }
  const choose = (option) => {
    write(row, option)
    show()
  }

  buttons.forEach((button, index) => button.addEventListener('click', () => choose(row.options[index])))
  el.append(h('span', { 'class': 'setting-seg', 'role': 'radiogroup', 'aria-label': row.label }, ...buttons))
  show()

  const step = (delta) => {
    const count = row.options.length
    const index = row.options.indexOf(read(row))

    choose(row.options[index < 0 ? 0 : (index + delta + count) % count])
  }

  behaviors.set(el, { step, enter: () => step(1) })
  controls.set(row.key, {
    value: () => read(row),
    update: () => {
      showHint()
      show()
    },
  })

  return el
}

const toggleRow = (row) => {
  const { el, showHint } = rowFrame(row)
  const button = h('button', { 'type': 'button', 'class': 'setting-switch', 'role': 'switch', 'aria-label': row.label })
  const show = () => button.setAttribute('aria-checked', String(Boolean(read(row))))
  const set = (on) => {
    write(row, on)
    show()
  }

  button.addEventListener('click', () => set(!read(row)))
  el.append(button)
  show()
  behaviors.set(el, { step: (delta) => set(delta > 0), enter: () => set(!read(row)) })
  controls.set(row.key, {
    value: () => Boolean(read(row)),
    update: () => {
      showHint()
      show()
    },
  })

  return el
}

const numberRow = (row) => {
  const { el, showHint } = rowFrame(row)
  const { min = -Infinity, max = Infinity, step: by = 1 } = row
  const minus = h('button', { 'type': 'button', 'text': '−', 'aria-label': `Less ${row.label}` })
  const plus = h('button', { 'type': 'button', 'text': '+', 'aria-label': `More ${row.label}` })
  const value = h('b')
  const show = () => {
    const current = Number(read(row)) || 0
    value.textContent = String(current)
    minus.disabled = current <= min
    plus.disabled = current >= max
  }
  const step = (delta) => {
    const next = Math.min(max, Math.max(min, (Number(read(row)) || 0) + delta * by))
    write(row, next)
    show()
  }

  minus.addEventListener('click', () => step(-1))
  plus.addEventListener('click', () => step(1))
  el.append(h('span', { class: 'setting-stepper' }, minus, value, plus))
  show()
  behaviors.set(el, { step })
  controls.set(row.key, {
    value: () => Number(read(row)) || 0,
    update: () => {
      showHint()
      show()
    },
  })

  return el
}

const actionRow = (row) => {
  const { el, showHint } = rowFrame(row)

  el.setAttribute('click-emit', row.emit)
  el.setAttribute('role', 'button')
  el.append(h('span', { 'class': 'setting-chevron', 'text': '›', 'aria-hidden': 'true' }))
  behaviors.set(el, { enter: () => el.click() })
  controls.set(row.key, { value: () => undefined, update: showHint })

  return el
}

// ---------------------------------------------------------------------------------------------------------------------
// Wallpaper grid

// The object URLs of the tiles shown, revoked when the grid is drawn again.
let objectUrls = []

const objectUrl = (blob) => {
  const url = URL.createObjectURL(blob)
  objectUrls.push(url)
  return url
}

const TICK =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>'

// One slot: `value` is its media (user slots). An empty slot (a placeholder, or a user slot without media) can only be
// filled; the others toggle on a click, and a user slot can be replaced.
const tileOf = (wall, index, value) => {
  const empty = wall.media ? !value : !wall.url || wall.url === PLACEHOLDER_URL
  const editable = Boolean(wall.editbale)
  const video = wall.media ? Boolean(value?.video) : Boolean(wall.video)
  const current = wallpaper.current?.slot === index
  const active = !empty && Boolean(wall.active)
  const tile = h('div', {
    'class': ['setting-tile', active && 'active', empty && 'empty', current && 'current'].filter(Boolean).join(' '),
    'data-slot': index,
    'data-editable': editable,
    'tabindex': '-1',
    'click-emit': empty ? null : `setting_wallpaper_toggle:${index}`,
    'title': empty ? 'Add an image or video' : `Wallpaper ${index + 1}`,
  })

  if (empty) {
    if (editable) {
      tile.append(
        h('span', {
          'class': 'setting-tile-add',
          'click-emit': `setting_wallpaper_edit:${index}`,
          'aria-label': 'Add an image or video',
          'text': '+',
        }),
      )
    }

    return tile
  }

  tile.style.backgroundImage = `url(${wall.media ? objectUrl(value.image) : wall.url})`
  tile.append(h('span', { class: 'setting-tick', html: TICK }))

  if (video) {
    tile.append(h('span', { class: 'setting-badge', text: 'VIDEO' }))
  }

  if (current) {
    tile.append(h('span', { class: 'setting-current', text: 'On screen' }))
  }

  if (editable) {
    tile.append(
      h('span', { 'class': 'setting-replace', 'click-emit': `setting_wallpaper_edit:${index}`, 'text': 'Replace' }),
    )
  }

  return tile
}

const tiles = () => [...(window.setting_wallpapers?.children || [])]

// The count in the heading, and the last active tile marked: it stays (new tabs would have none to show).
const showWallCount = () => {
  const active = tiles().filter((tile) => tile.classList.contains('active'))

  if (window.setting_wall_count) {
    window.setting_wall_count.textContent = `· ${active.length} in new tabs`
  }

  for (const tile of tiles()) {
    tile.classList.toggle('locked', active.length < 2 && tile.classList.contains('active'))
  }
}

const drawWallpapers = async (grid) => {
  const { wallpapers } = await chrome.storage.local.get('wallpapers')
  let stored = new Map()

  if (wallpapers.some((wall) => wall.media)) {
    try {
      stored = await media.all()
    } catch (error) {
      logger.error('Cannot read wallpapers from IndexedDB', error)
    }
  }

  // Drawn again meanwhile (the panel was reopened): that draw wins.
  if (!grid.isConnected) {
    return
  }

  objectUrls.forEach((url) => URL.revokeObjectURL(url))
  objectUrls = []
  grid.replaceChildren(...wallpapers.map((wall, index) => tileOf(wall, index, stored.get(index))))
  showWallCount()
}

const wallpaperRow = (row, heading) => {
  const el = h('div', { 'class': 'setting-row setting-walls', 'tabindex': '0', 'data-key': row.key })
  const grid = h('div', { id: 'setting_wallpapers', class: 'setting-tiles' })

  // Placeholders until the wallpapers are read.
  grid.append(...Array.from({ length: SLOTS }, () => h('div', { class: 'setting-tile loading' })))
  heading.append(' ', h('span', { id: 'setting_wall_count' }))
  el.append(
    grid,
    h('small', { text: 'Click a tile to offer it to new tabs · drop an image or video on a tile to replace it' }),
  )

  grid.addEventListener('dragover', (domEvent) => {
    const tile = domEvent.target.closest?.('.setting-tile[data-editable]')

    if (tile && domEvent.dataTransfer?.types.includes('Files')) {
      domEvent.preventDefault()
      tile.classList.add('drop')
    }
  })
  grid.addEventListener('dragleave', (domEvent) => domEvent.target.closest?.('.setting-tile')?.classList.remove('drop'))
  grid.addEventListener('drop', (domEvent) => {
    const tile = domEvent.target.closest?.('.setting-tile[data-editable]')
    const file = domEvent.dataTransfer?.files[0]

    if (tile && file) {
      domEvent.preventDefault()
      tile.classList.remove('drop')
      uploadWallpaper(Number(tile.dataset.slot), file, tile)
    }
  })

  // ←/→ walk the tiles, Enter / Space toggles (or fills) the one focused.
  behaviors.set(el, {
    step: (delta, target) => {
      const all = tiles().filter((tile) => !tile.classList.contains('loading'))
      const index = all.indexOf(target.closest?.('.setting-tile'))

      all[index < 0 ? 0 : Math.min(all.length - 1, Math.max(0, index + delta))]?.focus()
    },
    enter: (target) => {
      const tile = target.closest?.('.setting-tile')

      if (!tile) {
        return tiles()[0]?.focus()
      }

      const add = tile.querySelector('.setting-tile-add')

      return (add || tile).click()
    },
  })

  drawWallpapers(grid)

  return el
}

// ---------------------------------------------------------------------------------------------------------------------
// Raw config

let configOpen = false

const configRow = (row) => {
  const el = h('div', {
    'class': `setting-row setting-config${configOpen ? ' open' : ''}`,
    'tabindex': '0',
    'data-key': row.key,
  })
  const head = h(
    'div',
    { class: 'setting-config-head' },
    h('span', { class: 'setting-icon', html: row.icon }),
    h(
      'span',
      { class: 'setting-text' },
      h('span', { class: 'setting-label', text: row.label }),
      h('small', {
        text: 'Every setting, including those without a row here',
      }),
    ),
    h('span', { 'class': 'setting-chevron', 'text': '›', 'aria-hidden': 'true' }),
  )
  const input = h('textarea', { 'id': 'setting_config_input', 'spellcheck': 'false', 'aria-label': row.label })
  const status = h('span', { id: 'setting_config_status', role: 'status' })
  const save = h('button', { 'type': 'button', 'class': 'setting-button primary', 'click-emit': 'setting_config_save' })
  const show = () => (input.value = JSON.stringify(storage.config, null, 2))
  const toggle = () => {
    configOpen = !configOpen
    el.classList.toggle('open', configOpen)

    if (configOpen) {
      input.focus({ preventScroll: true })
      el.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' })
    }
  }

  save.textContent = 'Save'
  show()
  head.addEventListener('click', toggle)
  el.append(
    head,
    h('div', { class: 'setting-config-body' }, input, h('div', { class: 'setting-config-foot' }, status, save)),
  )
  behaviors.set(el, { enter: toggle })
  controls.set(row.key, {
    value: () => input.value,
    update: ({ values }) => values && show(),
  })

  return el
}

const configStatus = (text, error = false) => {
  window.setting_config_status.textContent = text
  window.setting_config_status.classList.toggle('error', error)
}

// ---------------------------------------------------------------------------------------------------------------------
// Panel

const CUSTOM = { wallpapers: wallpaperRow, config: configRow }

const ROWS = {
  text: textRow,
  secret: textRow,
  select: selectRow,
  toggle: toggleRow,
  number: numberRow,
  action: actionRow,
}

const drawRow = (row, heading) => (row.type === 'custom' ? row.render || CUSTOM[row.key] : ROWS[row.type])(row, heading)

setting.render = () => {
  controls.clear()

  const list = window.setting_list

  list.replaceChildren()

  for (const section of sections) {
    const heading = h('div', { 'class': 'setting-group', 'data-section': section.id, 'text': section.label })

    list.append(heading, ...section.rows.map((row) => drawRow(row, heading)))
  }
}

let restoreTo = null

setting.toggle = (state = !setting.isOpen) => {
  const wasOpen = setting.isOpen

  setting.isOpen = state
  window.setting.classList.toggle('open', state)

  if (state) {
    if (!wasOpen) {
      restoreTo = document.activeElement
    }

    setting.render()
    // Away from what was focused under the panel (a note): keys are the panel's now.
    window.setting_box.focus()
  } else if (wasOpen) {
    if (window.setting.contains(document.activeElement)) {
      document.activeElement.blur()
    }

    // Not into the click menu or the palette, closed by now: Enter would press a button no one sees.
    const hidden = [window.menu_click, window.palette].some((el) => el?.contains(restoreTo))

    if (restoreTo?.isConnected && restoreTo !== document.body && !hidden) {
      restoreTo.focus()
    }

    restoreTo = null
  }
}

const rows = () => [...window.setting_list.querySelectorAll('.setting-row')]

window.addEventListener('keydown', (domEvent) => {
  const { key, target, ctrlKey, metaKey, altKey } = domEvent

  // A key that ends an IME composition belongs to it.
  if (!setting.isOpen || domEvent.isComposing || domEvent.keyCode === 229 || ctrlKey || metaKey || altKey) {
    return
  }

  const typing = target.matches?.('input, textarea')
  const row = target.closest?.('.setting-row')

  if (key === 'Escape') {
    domEvent.preventDefault()

    // Out of the input first (its change is saved), then out of the panel.
    if (typing) {
      return row ? row.focus() : target.blur()
    }

    return setting.toggle(false)
  }

  if (typing) {
    return
  }

  if (key === 'ArrowDown' || key === 'ArrowUp') {
    domEvent.preventDefault()

    const all = rows()
    const index = all.indexOf(row)
    const next = index < 0 ? 0 : Math.min(all.length - 1, Math.max(0, index + (key === 'ArrowDown' ? 1 : -1)))

    return all[next]?.focus()
  }

  const behavior = row && behaviors.get(row)

  if ((key === 'ArrowLeft' || key === 'ArrowRight') && behavior?.step) {
    domEvent.preventDefault()
    behavior.step(key === 'ArrowRight' ? 1 : -1, target)
  } else if ((key === 'Enter' || key === ' ') && behavior?.enter && target.tagName !== 'BUTTON') {
    domEvent.preventDefault()
    behavior.enter(target)
  }
})

// A click on the dimmed page around the panel closes it.
window.setting.addEventListener('click', ({ target }) => {
  if (target === window.setting) {
    setting.toggle(false)
  }
})

// Store the picture (and video, or null) of wallpaper slot `index`, then point its metadata at it and show it on its
// tile. The metadata changes only after the Blobs are written.
// `fit` ('<w>x<h>') marks an image already cropped and compressed to that size; 'kept' and 'failed' mark an original
// that stays as it is.
const saveWallpaper = async (index, value, tile, fit) => {
  // `rev` stamps this upload, in the media and the metadata: a background conversion of the previous image checks it
  // before it writes.
  const rev = `${Date.now()}-${Math.random().toString(36).slice(2)}`

  await media.put(index, { ...value, rev })

  const { wallpapers } = await chrome.storage.local.get('wallpapers')
  const { active } = wallpapers[index]

  wallpapers[index] = {
    media: true,
    editbale: true,
    ...(active === undefined ? {} : { active }),
    ...(fit && { fit }),
    rev,
  }
  wallpaper.cache(wallpapers)

  await chrome.storage.local.set({ wallpapers })

  // The same element, drawn as the filled slot.
  const fresh = tileOf(wallpapers[index], index, value)

  tile.className = fresh.className
  tile.title = fresh.title
  tile.setAttribute('click-emit', fresh.getAttribute('click-emit'))
  tile.style.backgroundImage = fresh.style.backgroundImage
  tile.replaceChildren(...fresh.childNodes)
  showWallCount()
}

// Draw the first frame of a video file as a WebP Blob, cropped and scaled to `size` (see fitImage).
// Not covered by tests: jsdom cannot decode video or draw on a canvas.
const videoPoster = (file, size) =>
  new Promise((resolve, reject) => {
    const video = document.createElement('video')
    const source = document.createElement('source')
    const src = URL.createObjectURL(file)

    video.className = 'invisible'

    source.setAttribute('src', src)
    source.setAttribute('type', file.type)
    video.appendChild(source)
    document.body.appendChild(video)

    const cleanup = () => {
      video.remove()
      URL.revokeObjectURL(src)
    }

    // A video that cannot be decoded fires `error` on its <source>, not on the <video>.
    source.addEventListener(
      'error',
      () => {
        cleanup()
        reject(new Error('Cannot decode the video'))
      },
      { once: true },
    )

    video.addEventListener(
      'canplaythrough',
      () => {
        setTimeout(() => {
          fitImage(video, size).then(resolve, reject).finally(cleanup)
        }, 200)
      },
      { once: true },
    )
  })

// Put an image or video file into wallpaper slot `index` (from Replace, + or a drop on its tile).
const uploadWallpaper = async (index, file, tile) => {
  // Unknown zoom: no target, so the original is kept (and converted by a later boot that knows the zoom).
  const zoom = await pageZoom()
  const target = zoom ? targetSize(zoom) : { w: 0, h: 0 }
  const fitted = isValidSize(target)

  if (file.type.startsWith('video/')) {
    try {
      const size = fitted ? target : { w: holder.w_w, h: holder.w_h }
      const image = await videoPoster(file, size)

      return await saveWallpaper(index, { image, video: file }, tile, fitted && fitKey(target))
    } catch (error) {
      logger.error('Cannot save the video wallpaper', error)
      return alert('Cannot read this video')
    }
  }

  if (file.type.startsWith('image/')) {
    try {
      // Without a known screen size the original is kept (and converted by a later boot).
      let image = file
      let fit

      if (await keepsOriginal(file)) {
        fit = FIT_KEPT
      } else if (canFitBlob(target)) {
        try {
          image = await fitImage(file, target)
          fit = image === file ? FIT_KEPT : fitKey(target)
        } catch (error) {
          // The browser cannot convert it: the original is stored as it is.
          logger.warning('Wallpaper image kept as it is', error)
          fit = FIT_FAILED
        }
      }

      return await saveWallpaper(index, { image, video: null }, tile, fit)
    } catch (error) {
      logger.error('Cannot save the image wallpaper', error)
      return alert('Cannot read this image')
    }
  }

  alert('Only accept image or video')
}

event.on('setting_close', () => setting.toggle(false))
event.on('setting_open', () => setting.toggle(true))

// The wallpaper media and the note images as data URLs, or null when IndexedDB cannot be read.
const backupMedia = async () => {
  try {
    const slots = {}

    for (const [slot, { image, video }] of await media.all()) {
      slots[slot] = { image: await blobToDataUrl(image), video: video ? await blobToDataUrl(video) : null }
    }

    return slots
  } catch (error) {
    logger.error('Backup: wallpapers could not be read', error)
    return null
  }
}

const backupImages = async () => {
  try {
    const noteImages = {}

    for (const [hash, { blob }] of await images.all()) {
      noteImages[hash] = await blobToDataUrl(blob)
    }

    return noteImages
  } catch (error) {
    logger.error('Backup: note images could not be read', error)
    return null
  }
}

const MISSING_NAMES = { media: 'the wallpapers', images: 'the note images' }

// What IndexedDB cannot give is left out of the file and listed in `missing`: a restore of it then keeps what is there.
event.on('setting_backup', async () => {
  const slots = await backupMedia()
  const noteImages = await backupImages()
  const missing = [...(slots ? [] : ['media']), ...(noteImages ? [] : ['images'])]
  let local

  try {
    local = await chrome.storage.local.get()
  } catch (error) {
    logger.error('Backup failed', error)
    return window.alert('Backup failed')
  }

  const data = {
    local,
    storage: Object.fromEntries(Object.entries(window.localStorage).filter(notIndex)),
    ...(slots && { media: slots }),
    ...(noteImages && { images: noteImages }),
    ...(missing.length && { missing }),
  }

  const blob = new Blob([JSON.stringify(data)], { type: 'text/plain' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')

  anchor.href = url
  anchor.download = `sein-backup-${new Date().toLocaleDateString().replace(/\//g, '-')}.json`

  anchor.click()
  URL.revokeObjectURL(url)

  if (missing.length) {
    window.alert(
      `Backup saved without ${missing.map((name) => MISSING_NAMES[name]).join(' and ')}: they could not be read`,
    )
  }
})

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

// Parse a backup file and decode its media before anything is touched. Returns null when the file is not a backup
// (or a data URL is corrupt), so a bad file never wipes the current data.
const parseBackup = (text) => {
  try {
    const { local, storage, notes, media: slots, images: noteImages, missing = [] } = JSON.parse(text)

    if (!isObject(local) && !isObject(storage) && !Array.isArray(notes)) {
      return null
    }

    if ((local !== undefined && !isObject(local)) || (storage !== undefined && !isObject(storage))) {
      return null
    }

    if (notes !== undefined && !Array.isArray(notes)) {
      return null
    }

    if ((slots !== undefined && !isObject(slots)) || (noteImages !== undefined && !isObject(noteImages))) {
      return null
    }

    if (!Array.isArray(missing)) {
      return null
    }

    const blobs = Object.entries(slots || {}).map(([slot, { image, video }]) => {
      if (typeof image !== 'string' || (video != null && typeof video !== 'string') || !Number.isInteger(+slot)) {
        throw new Error('Invalid media slot')
      }

      return [+slot, { image: dataUrlToBlob(image), video: video ? dataUrlToBlob(video) : null }]
    })

    const imageBlobs = Object.entries(noteImages || {}).map(([hash, dataUrl]) => {
      if (typeof dataUrl !== 'string') {
        throw new Error('Invalid note image')
      }

      return [hash, dataUrlToBlob(dataUrl)]
    })

    // A backup that could not read them (see setting_backup) leaves the current media and images alone.
    const keepsMedia = missing.includes('media')
    const keepsImages = missing.includes('images')

    return { local, storage, notes, blobs, imageBlobs, hasMedia: slots !== undefined, keepsMedia, keepsImages }
  } catch (error) {
    logger.error('Invalid backup file', error)
    return null
  }
}

event.on('setting_restore', () => {
  pickFile('readAsText', async (_, text) => {
    const backup = parseBackup(text)

    if (!backup) {
      return window.alert('Invalid backup file')
    }

    const { local, storage, notes, blobs, imageBlobs, hasMedia, keepsMedia, keepsImages } = backup

    // Restore replaces everything, in an order where a step that fails leaves the current notes in place: IndexedDB
    // first (it is the store most likely to fail), then the backup's keys, and only then the removal of what the
    // backup does not have. When the backup carries wallpaper data, the wallpapers go too; a notes-only backup leaves
    // them alone.
    const replacesWallpapers = Boolean(local || hasMedia)
    const restoredImages = new Set()

    try {
      // Images are added, not replaced yet: the current notes may still reference the others. A note is never written
      // before the images it references.
      for (const [hash, blob] of imageBlobs) {
        const stored = await images.put(blob)
        restoredImages.add(stored)

        if (stored !== hash) {
          logger.warning('Restored note image has another hash than its key:', hash)
        }
      }

      // In one transaction: the media is all replaced, or not at all.
      if (replacesWallpapers && !keepsMedia) {
        await media.replace(blobs)
      }

      const current = Object.keys(await chrome.storage.local.get(null))

      // The mark of a finished notes migration (see noter.js) goes first: it must never outlive the legacy notes it
      // was written for, or the backup's legacy notes would be taken for deleted ones.
      if (current.includes(LEGACY_MIGRATED) && !(local && LEGACY_MIGRATED in local)) {
        await chrome.storage.local.remove(LEGACY_MIGRATED)
      }

      if (local) {
        await chrome.storage.local.set(local)
      }

      // `notes` is the format of older backups. It replaces every note, including those of `local`.
      if (notes) {
        await noter.replaceAll(notes)
      }

      // Notes (new and legacy format) and legacy videos the backup does not have.
      const stale = current.filter(
        (key) =>
          !(local && key in local) &&
          (key === 'notes' ||
            key === 'version' ||
            (key.startsWith('note_') && !notes) ||
            (replacesWallpapers && key.startsWith('wallpaper_videos_'))),
      )

      if (stale.length) {
        await chrome.storage.local.remove(stale)
      }

      // The notes index describes the notes being replaced.
      for (const key of Object.keys(window.localStorage)) {
        if (key.startsWith(INDEX_PREFIX)) {
          window.localStorage.removeItem(key)
        }
      }

      if (storage) {
        Object.assign(window.localStorage, Object.fromEntries(Object.entries(storage).filter(notIndex)))
      }
    } catch (error) {
      logger.error('Restore failed', error)
      return window.alert('Restore failed')
    }

    // A full backup carries the note images: the others go now that no note references them. Left behind on a failure,
    // they are only orphans (the images cleanup removes them later).
    if (local && !keepsImages) {
      try {
        await images.retain(restoredImages)
      } catch (error) {
        logger.warning('Restore: old note images could not be removed', error)
      }
    }

    window.alert('Restore completed')
    window.location.reload()
  })
})

// The raw config: any JSON object. The rows show it at once; a parse error stays next to the button.
event.on('setting_config_save', () => {
  let config

  try {
    config = JSON.parse(window.setting_config_input.value)
  } catch (error) {
    return configStatus(`Invalid JSON: ${error.message}`, true)
  }

  if (!isObject(config)) {
    return configStatus('The config must be a JSON object', true)
  }

  storage.config = config

  if (LOG_LEVELS.includes(config.log_level)) {
    logger.log_level = config.log_level
  }

  refresh({ values: true })
  configStatus('Saved')
})

// Offer a wallpaper to new tabs, or stop: the last one offered stays.
event.on('setting_wallpaper_toggle', async (index, { target }) => {
  const { wallpapers } = await chrome.storage.local.get('wallpapers')
  const wall = wallpapers[+index]
  const active = !wall.active

  if (!active && wallpapers.filter((w) => w.active).length < 2) {
    return
  }

  wall.active = active
  wallpaper.cache(wallpapers)

  await chrome.storage.local.set({ wallpapers })

  target.classList.toggle('active', active)
  showWallCount()
})

event.on('setting_wallpaper_edit', (index, { target }) => {
  const tile = target.closest('.setting-tile')

  pickFile(null, (file) => uploadWallpaper(+index, file, tile))
})

export default setting
