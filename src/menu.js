// The click menu: the context menu of the empty background (in place of Chrome's), opened at the mouse. It shows the
// wallpaper on screen, with previous / next through every slot that holds one and a tick that offers it to new tabs,
// the workspaces (and the trash) to switch to, and quick actions: a new note where the menu was opened, sort, settings.
import event from './core/event'
import logger from './core/logger'
import storage from './core/storage'
import util from './core/util'
import noter from './noter'
import wallpaper from './wallpaper'

const TRASH = -1

// Space kept between the menu and the edges of the window.
const MARGIN = 8

// How far above and left of the mouse the menu's top left corner is.
const OFFSET = 20

// The ids of the elements that make up the empty background (the wallpaper, and the box the notes are in).
const BACKGROUND = new Set(['wall', 'wall_video', 'note_box'])

const TRASH_ICON =
  '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" ' +
  'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg>'

const menu = { isOpen: false, x: 0, y: 0 }

const isBackground = (target) =>
  target === document.body || target === document.documentElement || BACKGROUND.has(target?.id)

const chip = (workspace, label, current) => {
  const active = workspace === current

  return `<button class="menu-chip${workspace === TRASH ? ' menu-trash' : ''}${active ? ' active' : ''}"
    click-emit="menu_workspace:${workspace}" aria-pressed="${active}">${label}</button>`
}

// The slots that hold a wallpaper, read each time the menu opens (see wallpaper.slots).
let slots = []

const currentSlot = () => slots.find((w) => w.slot === wallpaper.current?.slot)

menu.render = () => {
  const image = wallpaper.current?.image
  const shown = currentSlot()
  const active = Boolean(shown?.active)

  window.menu_wall_preview.style.backgroundImage = image ? `url("${image}")` : ''
  window.menu_wall_label.textContent = shown ? `${slots.indexOf(shown) + 1} / ${slots.length}` : ''
  window.menu_wall_prev.disabled = slots.length < 2
  window.menu_wall_next.disabled = slots.length < 2

  // The last active wallpaper stays: new tabs would have none to show.
  window.menu_wall_active.setAttribute('aria-pressed', String(active))
  window.menu_wall_active.disabled = !shown || (active && slots.filter((w) => w.active).length < 2)

  const current = noter.workspace
  const workspaces = [...Array(storage.config?.number_of_workspace ?? 2).keys()]

  window.menu_workspaces.innerHTML =
    workspaces.map((workspace) => chip(workspace, workspace, current)).join('') +
    chip(TRASH, `${TRASH_ICON}Trash ${noter.trashCount()}`, current)
}

menu.open = (x, y) => {
  const el = window.menu_click

  menu.x = x
  menu.y = y
  menu.isOpen = true
  menu.render()

  // Its top left corner a little above and left of the mouse, kept inside the window. Measured while still invisible
  // (it keeps its layout when closed), placed, then faded in.
  const left = Math.max(MARGIN, Math.min(x - OFFSET, holder.w_w - el.offsetWidth - MARGIN))
  const top = Math.max(MARGIN, Math.min(y - OFFSET, holder.w_h - el.offsetHeight - MARGIN))

  el.style.transform = `translate(${left}px, ${top}px)`
  el.classList.add('open')

  readSlots()
}

const readSlots = async () => {
  try {
    slots = await wallpaper.slots()
  } catch (error) {
    logger.error('menu: wallpapers could not be read', error)
  }

  if (menu.isOpen) {
    menu.render()
  }
}

menu.close = () => {
  menu.isOpen = false
  window.menu_click.classList.remove('open')
}

// The context menu of the background is this one, instead of Chrome's. Notes, links and the panels keep Chrome's.
document.addEventListener('contextmenu', (domEvent) => {
  if (isBackground(domEvent.target)) {
    domEvent.preventDefault()
    menu.open(domEvent.clientX, domEvent.clientY)
  }
})

document.addEventListener('click', ({ target }) => {
  if (menu.isOpen && !window.menu_click.contains(target)) {
    menu.close()
  }
})

window.addEventListener('keydown', ({ key }) => {
  if (key === 'Escape' && menu.isOpen) {
    menu.close()
  }
})

const run = (name, action) =>
  event.on(name, async (payload) => {
    try {
      await action(payload)
    } catch (error) {
      logger.error(`menu: ${name} failed`, error)
    }
  })

run('menu_wallpaper', async (delta) => {
  await wallpaper.step(Number(delta))

  // A slot skipped for missing media may have stopped being active.
  await readSlots()
})

run('menu_wallpaper_active', async () => {
  const shown = currentSlot()

  if (!shown) {
    return
  }

  await wallpaper.setActive(shown.slot, !shown.active)
  await readSlots()
})

run('menu_workspace', async (workspace) => {
  const switching = noter.switchWorkspace(Number(workspace))

  menu.render()
  await switching

  // The trash count is known once the trash is read.
  if (menu.isOpen) {
    menu.render()
  }
})

// A new note where the menu was opened, kept inside the window, ready to type in.
run('menu_note_add', () => {
  menu.close()

  const note = noter.createObject()
  note.x = Math.max(0, Math.min(menu.x, holder.w_w - note.w))
  note.y = Math.max(0, Math.min(menu.y, holder.w_h - note.h))

  noter.add(note)
  noter.save()
  document.querySelector(`[note-editor-id="${note.id}"]`)?.focus()
})

// Sort: press it to pack the notes into the screen, or hold and drag it to pack them into the area up to the mouse.
// The menu fades out as soon as the mouse moves, so the notes being packed can be seen; it closes on release.
const bootSort = () => {
  const caller = util.throttle(100)
  let dragging = false
  let x = 0
  let y = 0

  window.menu_sort.addEventListener('mousedown', (domEvent) => {
    if (domEvent.button !== 0) {
      return
    }

    dragging = true
    x = domEvent.clientX
    y = domEvent.clientY

    caller.execute(() => noter.sort())
  })

  window.addEventListener('mousemove', (domEvent) => {
    if (!domEvent.buttons || !dragging) {
      return
    }

    if (Math.abs(domEvent.clientX - x) < 5 && Math.abs(domEvent.clientY - y) < 5) {
      return
    }

    x = domEvent.clientX
    y = domEvent.clientY

    menu.close()
    caller.execute(() => noter.sort(x, y + 100))
  })

  window.addEventListener('mouseup', () => {
    if (dragging) {
      dragging = false
      menu.close()
    }
  })
}

bootSort()

run('menu_settings', () => {
  menu.close()
  event.emit('setting_open')
})

export default menu
