import { describe, it, expect, vi } from 'vitest'
import { bootApp } from './helpers/bootApp'
import { makeNote, NOW, DAY } from './helpers/fixtures'

const W0 = { slot: 0, url: 'img/w0.jpg', video: 'video/w0.mp4', active: true }
const W1 = { slot: 1, url: 'img/w1.jpg', video: 'video/w1.mp4', active: true }
const META = [
  { url: 'img/w0.jpg', video: 'video/w0.mp4', active: true },
  { url: 'img/w1.jpg', video: 'video/w1.mp4' },
  { url: 'img/w2.jpg', video: 'video/w2.mp4' },
]

const menuEl = () => document.querySelector('#menu_click')
const isOpen = () => menuEl().classList.contains('open')
const chips = () =>
  [...document.querySelectorAll('#menu_workspaces .menu-chip')].map((el) => [
    el.textContent.trim(),
    el.classList.contains('active'),
  ])

// A right click (or the menu key): the browser sends `contextmenu`. Resolves with whether Chrome's menu was cancelled.
const openAt = async (app, target, clientX, clientY) => {
  const el = typeof target === 'string' ? document.querySelector(target) : target
  const domEvent = new window.MouseEvent('contextmenu', {
    bubbles: true,
    cancelable: true,
    clientX,
    clientY,
    button: 2,
  })
  el.dispatchEvent(domEvent)
  await app.flush()
  return domEvent.defaultPrevented
}

const boot = (options = {}) =>
  bootApp({
    localStorage: { last_clear_trash: NOW, ...options.localStorage },
    chromeLocal: options.chromeLocal ?? {},
    ...options.rest,
  })

describe('click menu', () => {
  it('replaces Chrome menu on the background, at the mouse; closes on Escape and on a click outside', async () => {
    const app = await boot()
    expect(isOpen()).toBe(false)

    expect(await openAt(app, '#wall_video', 200, 120)).toBe(true)
    expect(isOpen()).toBe(true)
    expect(menuEl().style.transform).toBe('translate(180px, 100px)')

    window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape' }))
    expect(isOpen()).toBe(false)

    expect(await openAt(app, '#wall', 10, 10)).toBe(true)
    expect(isOpen()).toBe(true)
    // Near the top left corner, the margin is kept.
    expect(menuEl().style.transform).toBe('translate(8px, 8px)')

    // A click inside keeps it, a click outside closes it.
    await app.click('.menu-heading')
    expect(isOpen()).toBe(true)
    await app.click('#wall_video')
    expect(isOpen()).toBe(false)

    // A left click on the background opens nothing.
    await app.click('#wall_video')
    expect(isOpen()).toBe(false)
  })

  it('opens again where the next right click is', async () => {
    const app = await boot()

    await openAt(app, '#wall_video', 100, 100)
    await openAt(app, '#wall_video', 500, 300)
    expect(isOpen()).toBe(true)
    expect(menuEl().style.transform).toBe('translate(480px, 280px)')
  })

  it('is kept inside the window near its edges', async () => {
    const app = await boot()

    // jsdom has no layout: give the menu its size.
    Object.defineProperty(menuEl(), 'offsetWidth', { configurable: true, value: 300 })
    Object.defineProperty(menuEl(), 'offsetHeight', { configurable: true, value: 280 })

    // Window 1600 x 900, margin 8.
    await openAt(app, '#wall_video', 1500, 800)
    expect(menuEl().style.transform).toBe('translate(1292px, 612px)')

    await openAt(app, '#wall_video', 600, 400)
    expect(menuEl().style.transform).toBe('translate(580px, 380px)')
  })

  it('leaves Chrome menu on a note', async () => {
    const note = makeNote({ workspace: 0 })
    const app = await boot({ chromeLocal: { [`note_${note.id}`]: note } })

    expect(await openAt(app, `[note-editor-id="${note.id}"]`, 150, 150)).toBe(false)
    expect(isOpen()).toBe(false)
  })

  it('lists the workspaces and the trash, and switches to the one clicked', async () => {
    const n0 = makeNote({ workspace: 0 })
    const n2 = makeNote({ workspace: 2 })
    const trashed = makeNote({ workspace: -1, removeAt: NOW - DAY })
    const app = await boot({
      chromeLocal: { notes: [n0, n2, trashed], version: NOW - DAY },
      // A key from when the number of workspaces could be set: there are always 6 now.
      localStorage: { config: { log_level: 'error', number_of_workspace: 3 }, workspace: 0 },
    })

    await openAt(app, '#wall_video', 100, 100)
    expect(chips()).toEqual([
      ['0', true],
      ['1', false],
      ['2', false],
      ['3', false],
      ['4', false],
      ['5', false],
      ['Trash 1', false],
    ])

    await app.click('[click-emit="menu_workspace:2"]')
    expect(app.ls('workspace')).toBe(2)
    expect(app.renderedNoteIds()).toEqual([n2.id])
    expect(isOpen()).toBe(true)
    expect(chips()[2]).toEqual(['2', true])

    await app.click('[click-emit="menu_workspace:-1"]')
    expect(app.ls('workspace')).toBe(-1)
    expect(app.renderedNoteIds()).toEqual([trashed.id])
    expect(chips()[6]).toEqual(['Trash 1', true])
  })

  it('counts the trash from the index before the trash is read', async () => {
    const t1 = makeNote({ workspace: -1, removeAt: NOW - DAY })
    const t2 = makeNote({ workspace: -1, removeAt: NOW - DAY })
    const n0 = makeNote({ workspace: 0 })
    const app = await boot({
      chromeLocal: { notes: [n0, t1, t2], version: NOW - DAY },
    })

    // A second boot has the index: the trash is not read until it is shown.
    await app.flush()
    const again = await bootApp({
      localStorage: Object.fromEntries(Object.keys(window.localStorage).map((key) => [key, app.ls(key)])),
      chromeLocal: { ...app.chrome.storage.local.data },
    })

    await openAt(again, '#wall_video', 100, 100)
    expect(chips().at(-1)).toEqual(['Trash 2', false])
  })

  it('adds a note where it was opened, stored and focused', async () => {
    const app = await boot()

    await openAt(app, '#wall_video', 400, 250)
    await app.click('#menu_note_add')

    expect(isOpen()).toBe(false)
    const [stored] = app.storedNotes()
    expect(stored).toMatchObject({ x: 400, y: 250, workspace: 0 })
    expect(stored.updatedAt).toBe(NOW)
    expect(app.renderedNoteIds()).toEqual([stored.id])
    expect(document.activeElement.getAttribute('note-editor-id')).toBe(stored.id)
  })

  it('keeps a new note inside the window', async () => {
    const app = await boot()

    await openAt(app, '#wall_video', 1590, 890)
    await app.click('#menu_note_add')

    expect(app.storedNotes()[0]).toMatchObject({ x: 1300, y: 800 })
  })

  it('sorts the notes (pressed or dragged) and opens the settings', async () => {
    const note = makeNote({ workspace: 0, x: 900, y: 600 })
    const app = await boot({ chromeLocal: { [`note_${note.id}`]: note } })

    // Pressed: packed into the screen, closed on release.
    await openAt(app, '#wall_video', 100, 100)
    await app.mouse('mousedown', '#menu_sort', { clientX: 300, clientY: 300 })
    expect(app.notePosition(note.id)).not.toEqual({ x: 900, y: 600 })
    expect(isOpen()).toBe(true)
    await app.mouse('mouseup', null)
    expect(isOpen()).toBe(false)

    // Held and dragged: the menu fades out at once, and the notes are packed into the area up to the mouse.
    await app.advance(200)
    await openAt(app, '#wall_video', 100, 100)
    await app.mouse('mousedown', '#menu_sort', { clientX: 300, clientY: 300 })
    await app.advance(200)
    await app.mouse('mousemove', null, { clientX: 600, clientY: 300, buttons: 1 })
    expect(isOpen()).toBe(false)
    await app.advance(200)
    await app.mouse('mouseup', null)
    expect(app.storedNotes()[0].x + app.storedNotes()[0].w).toBeLessThanOrEqual(600)

    await openAt(app, '#wall_video', 100, 100)
    await app.click('#menu_settings')
    expect(isOpen()).toBe(false)
    expect(document.querySelector('#setting').classList.contains('open')).toBe(true)
  })

  describe('wallpaper', () => {
    const wall = () => document.querySelector('#wall').style.backgroundImage
    const label = () => document.querySelector('#menu_wall_label').textContent
    const tick = () => document.querySelector('#menu_wall_active')
    const ticked = () => tick().getAttribute('aria-pressed') === 'true'

    it('slides through every slot that holds a wallpaper, active or not, and leaves the empty ones out', async () => {
      const app = await boot()

      // First boot: 3 default wallpapers (only the first active) and 9 empty slots.
      await openAt(app, '#wall_video', 100, 100)
      expect(document.querySelector('#menu_wall_preview').style.backgroundImage).toContain('img/w0.jpg')
      expect(label()).toBe('1 / 3')

      await app.click('#menu_wall_next')
      expect(wall()).toContain('img/w1.jpg')
      expect([...document.querySelectorAll('#wall_video source')].map((s) => s.getAttribute('src'))).toEqual([
        'video/w1.mp4',
      ])
      expect(document.querySelector('#wall_video').autoplay).toBe(true)
      expect(document.querySelector('#menu_wall_preview').style.backgroundImage).toContain('img/w1.jpg')
      expect(label()).toBe('2 / 3')
      expect(isOpen()).toBe(true)

      await app.click('#menu_wall_prev')
      await app.click('#menu_wall_prev')
      expect(wall()).toContain('img/w2.jpg')
      expect(label()).toBe('3 / 3')
      expect(document.querySelectorAll('#wall_video').length).toBe(1)

      // Sliding changes nothing stored.
      expect(app.ls('wallpapers')).toEqual([W0])
    })

    it('the tick offers the wallpaper on screen to new tabs, but never takes the last one away', async () => {
      const app = await boot()

      await openAt(app, '#wall_video', 100, 100)
      expect(ticked()).toBe(true)
      expect(tick().disabled).toBe(true)

      await app.click('#menu_wall_next')
      expect(ticked()).toBe(false)
      expect(tick().disabled).toBe(false)

      await app.click('#menu_wall_active')
      expect(ticked()).toBe(true)
      expect(app.chrome.storage.local.data.wallpapers[1].active).toBe(true)
      expect(app.ls('wallpapers')).toEqual([W0, W1])

      // Two are active now: either can go.
      await app.click('#menu_wall_prev')
      expect(tick().disabled).toBe(false)
      await app.click('#menu_wall_active')
      expect(ticked()).toBe(false)
      expect(app.chrome.storage.local.data.wallpapers[0].active).toBe(false)
      expect(app.ls('wallpapers')).toEqual([W1])
    })

    it('reads a user slot only when slid to, and revokes its URLs when it is replaced', async () => {
      const image = new window.Blob(['img'], { type: 'image/png' })
      const app = await boot({
        localStorage: { wallpapers: [W0] },
        chromeLocal: { wallpapers: [...META, {}, { media: true, editbale: true }] },
        rest: { media: { 4: { image, video: null } } },
      })
      // The harness installs its own revokeObjectURL at boot.
      const revoke = vi.spyOn(URL, 'revokeObjectURL')

      await openAt(app, '#wall_video', 100, 100)
      expect(label()).toBe('1 / 4')
      expect([...app.objectUrls.values()]).not.toContain(image)

      await app.click('#menu_wall_prev')
      const url = [...app.objectUrls].find(([, blob]) => blob === image)[0]
      expect(wall()).toContain(url)
      expect(document.querySelectorAll('#wall_video source').length).toBe(0)
      expect(ticked()).toBe(false)
      expect(revoke).not.toHaveBeenCalled()

      await app.click('#menu_wall_next')
      expect(wall()).toContain('img/w0.jpg')
      expect(revoke).toHaveBeenCalledWith(url)
    })

    it('skips a user slot without media, which stops being active, and keeps the wallpaper on screen', async () => {
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
      vi.spyOn(Math, 'random').mockReturnValue(0)
      const app = await boot({
        localStorage: { wallpapers: [W0, { slot: 3, media: true, editbale: true, active: true }] },
        chromeLocal: { wallpapers: [META[0], {}, {}, { media: true, editbale: true, active: true }] },
      })

      await openAt(app, '#wall_video', 100, 100)
      await app.click('#menu_wall_next')

      expect(wall()).toContain('img/w0.jpg')
      expect(app.ls('wallpapers')).toEqual([W0])
      expect(app.chrome.storage.local.data.wallpapers[3].active).toBe(false)
      expect(label()).toBe('1 / 2')
      expect(tick().disabled).toBe(true)
      expect(errors).toHaveBeenCalledTimes(1)
    })
  })
})
