import { describe, it, expect, vi, onTestFinished } from 'vitest'
import { bootApp, stubFilePicker } from './helpers/bootApp'
import { makeNote, NOW, DAY, BACKUP_FIXTURE } from './helpers/fixtures'

const TOP_SITES = [{ url: 'https://a.test/', title: 'A' }]

const bookmarkTree = (extra = []) => [
  {
    children: [
      {
        title: 'Bookmarks bar',
        parentId: '0',
        children: [
          { url: 'https://b.test/', title: 'B' },
          { title: 'tools', parentId: '5', children: [{ url: 'https://c.test/', title: 'C' }] },
          ...extra,
        ],
      },
    ],
  },
]

describe('wallpaper', () => {
  it('first boot seeds wallpapers and shows the active one', async () => {
    const app = await bootApp()
    const data = app.chrome.storage.local.data

    expect(data.wallpapers).toHaveLength(12)
    expect(data.wallpapers.slice(0, 3).map((w) => w.url)).toEqual(['img/w0.jpg', 'img/w1.jpg', 'img/w2.jpg'])
    expect(data.wallpapers.slice(3)).toEqual(Array(9).fill({ url: 'img/placeholder.png', editbale: true }))
    expect([data.wallpaper_videos_0, data.wallpaper_videos_1, data.wallpaper_videos_2]).toEqual([
      'video/w0.mp4',
      'video/w1.mp4',
      'video/w2.mp4',
    ])
    expect(app.ls('wallpapers')).toEqual([{ url: 'img/w0.jpg', video: 0, active: true }])
    expect(document.querySelector('#wall').style.backgroundImage).toContain('img/w0.jpg')
    expect(document.querySelector('#wall_video source').getAttribute('src')).toBe('video/w0.mp4')
  })
})

describe('wallpaper with nothing active', () => {
  it('leaves the wall empty when no wallpaper is active', async () => {
    await bootApp({ localStorage: { wallpapers: [] } })

    expect(document.querySelector('#wall').style.backgroundImage).toBe('')
    expect(document.querySelector('#wall_video source')).toBeNull()
  })
})

describe('bookmark', () => {
  const boot = (localStorage = {}) => bootApp({ topSites: TOP_SITES, bookmarkTree: bookmarkTree(), localStorage })
  const labels = () => [...document.querySelectorAll('#bookmark_bar .label')].map((el) => el.textContent)
  const parentOf = (id) => document.querySelector(`[data-parent-id="${id}"]`).parentNode
  const expectState = (id, state) => {
    const { classList } = parentOf(id)
    expect(classList.contains(state)).toBe(true)
    expect(classList.contains(state === 'open' ? 'close' : 'open')).toBe(false)
  }

  it('renders most visited and the bookmark tree', async () => {
    await boot()

    expect(labels()).toEqual(['Most visited', 'Bookmarks bar', 'tools'])
    const link = document.querySelector('#bookmark_bar a[href="https://a.test/"]')
    expect(link.querySelector('img').getAttribute('src')).toBe(
      'chrome-extension://test/_favicon/?pageUrl=https://a.test/',
    )
    expect(link.querySelector('.title').textContent).toBe('A')
    expect(document.querySelector('#bookmark_bar a[href="https://c.test/"]')).not.toBeNull()
  })

  it('header click toggles and persists', async () => {
    const app = await boot()

    await app.click('[data-parent-id="tools-5"]')
    expectState('tools-5', 'close')
    expect(app.ls('bookmark:parent:tools-5')).toBe('close')

    await app.click('[data-parent-id="tools-5"] .label')
    expectState('tools-5', 'open')
    expect(app.ls('bookmark:parent:tools-5')).toBe('open')
  })

  it('stored state is applied on render', async () => {
    await boot({ 'bookmark:parent:tools-5': 'close' })

    expectState('tools-5', 'close')
    expectState('Bookmarks bar-0', 'open')
  })

  it('bookmark change re-renders', async () => {
    const app = await boot()
    app.chrome.fixtures.bookmarkTree = bookmarkTree([{ url: 'https://d.test/', title: 'D' }])

    app.chrome.bookmarks.fire('onCreated')
    await app.flush()

    expect(document.querySelector('#bookmark_bar a[href="https://d.test/"]')).not.toBeNull()
    expect(labels()).toEqual(['Most visited', 'Bookmarks bar', 'tools'])
  })
})

describe('setting', () => {
  const settingBox = () => document.querySelector('#setting_box')
  const configInput = () => document.querySelector('#setting_config_input')

  it('opens with the current config and closes', async () => {
    const app = await bootApp()

    await app.click('#btn_settings')
    expect(settingBox().classList.contains('hidden')).toBe(false)
    expect(configInput().value).toBe(JSON.stringify(app.ls('config'), null, 2))

    await app.click('.setting-close')
    expect(settingBox().classList.contains('hidden')).toBe(true)
  })

  it('saves a valid config', async () => {
    const app = await bootApp()
    await app.click('#btn_settings')

    configInput().value = '{"log_level":"debug","number_of_workspace":4}'
    await app.click('[click-emit="setting_config_save"]')

    expect(app.ls('config')).toEqual({ log_level: 'debug', number_of_workspace: 4 })
    expect(window.alert).toHaveBeenCalledWith('Save config success')
  })

  it('rejects an invalid config', async () => {
    const app = await bootApp()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await app.click('#btn_settings')
    const before = app.ls('config')

    configInput().value = '{bad'
    await app.click('[click-emit="setting_config_save"]')

    expect(app.ls('config')).toEqual(before)
    expect(window.alert).toHaveBeenCalledWith('Parse and save config error')
  })

  it('toggles a wallpaper on', async () => {
    const app = await bootApp()
    await app.click('#btn_settings')

    const tile = '[click-emit="setting_wallpaper_toggle:1"]'
    await app.click(tile)

    expect(app.chrome.storage.local.data.wallpapers[1].active).toBe(true)
    expect(app.ls('wallpapers').map((w) => w.url)).toEqual(['img/w0.jpg', 'img/w1.jpg'])
    expect(document.querySelector(tile).classList.contains('active')).toBe(true)
  })

  it('toggles an active wallpaper off', async () => {
    const app = await bootApp()
    await app.click('#btn_settings')

    const tile = '[click-emit="setting_wallpaper_toggle:0"]'
    await app.click(tile)

    expect(app.chrome.storage.local.data.wallpapers[0].active).toBe(false)
    expect(app.ls('wallpapers')).toEqual([])
    expect(document.querySelector(tile).classList.contains('active')).toBe(false)
  })

  it('uploads an image into an editable wallpaper slot', async () => {
    const app = await bootApp()
    await app.click('#btn_settings')
    stubFilePicker(new window.File(['png-bytes'], 'w.png', { type: 'image/png' }))
    const edit = '[click-emit="setting_wallpaper_edit:3"]'
    const tile = document.querySelector(edit).parentElement

    await app.click(edit)
    await app.waitFor(() => app.chrome.storage.local.data.wallpaper_videos_3 === '')

    const { wallpapers } = app.chrome.storage.local.data
    expect(wallpapers[3].url).toMatch(/^data:image\/png;base64,/)
    expect(wallpapers[3].editbale).toBe(true)
    expect(tile.style.backgroundImage).toContain(wallpapers[3].url)
    // The slot is not active yet, so the active cache is unchanged.
    expect(app.ls('wallpapers').map((w) => w.url)).toEqual(['img/w0.jpg'])
  })

  it('rejects a file that is neither image nor video', async () => {
    const app = await bootApp()
    await app.click('#btn_settings')
    stubFilePicker(new window.File(['text'], 'notes.txt', { type: 'text/plain' }))

    await app.click('[click-emit="setting_wallpaper_edit:3"]')
    await app.waitFor(() => window.alert.mock.calls.length > 0)

    expect(window.alert).toHaveBeenCalledWith('Only accept image or video')
    expect(app.chrome.storage.local.data.wallpapers[3].url).toBe('img/placeholder.png')
  })

  it('backup downloads chrome.storage.local and localStorage', async () => {
    const app = await bootApp({ chromeLocal: { notes: [makeNote()], version: NOW - DAY } })
    let blob = null
    // jsdom has no URL.createObjectURL: stub it for this test only.
    URL.createObjectURL = vi.fn((b) => {
      blob = b
      return 'blob:backup'
    })
    URL.revokeObjectURL = vi.fn()
    onTestFinished(() => {
      delete URL.createObjectURL
      delete URL.revokeObjectURL
    })
    let download = null
    vi.spyOn(window.HTMLAnchorElement.prototype, 'click').mockImplementation(function () {
      download = this.download
    })

    await app.click('[click-emit="setting_backup"]')

    const data = JSON.parse(await blob.text())
    expect(data.local).toEqual(app.chrome.storage.local.data)
    expect(data.storage.config).toBe(window.localStorage.config)
    expect(download).toMatch(/^sein-backup-/)
  })

  it('restore writes localStorage and chrome.storage.local', async () => {
    const app = await bootApp()
    const file = new window.File([JSON.stringify(BACKUP_FIXTURE)], 'backup.json', { type: 'application/json' })
    stubFilePicker(file)
    // jsdom cannot reload the page; restore ends with window.location.reload().
    vi.spyOn(console, 'error').mockImplementation(() => {})

    await app.click('[click-emit="setting_restore"]')
    await app.waitFor(() => window.alert.mock.calls.length > 0)

    expect(window.alert).toHaveBeenCalledWith('Restore completed')
    for (const [key, value] of Object.entries(BACKUP_FIXTURE.storage)) {
      expect(window.localStorage[key]).toBe(value)
    }
    expect(app.chrome.storage.local.data.notes).toEqual(BACKUP_FIXTURE.local.notes)
    expect(app.chrome.storage.local.data.wallpapers).toEqual(BACKUP_FIXTURE.local.wallpapers)
  })
})

describe('click emitter', () => {
  const nest = (depth) => {
    let el = document.querySelector('#btn_add_note')
    for (let i = 0; i < depth; i++) {
      const span = document.createElement('span')
      el.appendChild(span)
      el = span
    }
    return el
  }

  it('finds click-emit up to 5 ancestors', async () => {
    const app = await bootApp()

    await app.click(nest(5))

    expect(app.storedNotes()).toHaveLength(1)
  })

  it('stops looking after 5 ancestors', async () => {
    const app = await bootApp()

    await app.click(nest(6))

    expect(app.storedNotes()).toHaveLength(0)
  })
})

describe('modal', () => {
  it('image in a note opens the modal, clicking the backdrop closes it', async () => {
    const note = makeNote({ msg: '<img src="x.png">' })
    const app = await bootApp({
      chromeLocal: { notes: [note], version: NOW - DAY },
      localStorage: { last_clear_trash: NOW },
    })

    await app.click(app.noteEl(note.id).querySelector('img'))
    expect(document.querySelector('#modal').classList.contains('modal-show')).toBe(true)
    expect(document.querySelector('#modal_content img').getAttribute('src')).toContain('x.png')

    await app.click('#modal')
    expect(document.querySelector('#modal').classList.contains('modal-show')).toBe(false)
  })
})

describe('config and logging', () => {
  it('a corrupted config is reported and replaced by the defaults', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})

    const app = await bootApp({ rawLocalStorage: { config: '{not json' } })

    expect(consoleError).toHaveBeenCalledWith(
      expect.stringContaining('ERROR'),
      expect.any(String),
      'storage: Parse json fail, key: ',
      'config',
    )
    // CURRENT BEHAVIOR: the broken config (and any sync_url in it) is silently overwritten with the defaults.
    expect(app.ls('config')).toEqual({ log_level: 'error', number_of_workspace: 2 })
  })

  it('log_level debug logs note saves', async () => {
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {})
    vi.spyOn(console, 'info').mockImplementation(() => {})
    const app = await bootApp({ localStorage: { config: { log_level: 'debug', number_of_workspace: 2 } } })
    debug.mockClear()

    await app.click('#btn_add_note')

    expect(debug).toHaveBeenCalledWith(
      expect.stringContaining('DEBUG'),
      expect.any(String),
      'noter: Noter save:',
      expect.any(Array),
    )
  })

  it('log_level error keeps debug and info quiet after boot', async () => {
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {})
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    const app = await bootApp()
    debug.mockClear()
    info.mockClear()

    await app.click('#btn_add_note')
    await app.click('#btn_switch_workspace')

    expect(debug).not.toHaveBeenCalled()
    expect(info).not.toHaveBeenCalled()
  })
})

describe('window resize', () => {
  it('uses the new viewport size to clamp a dragged note', async () => {
    const note = makeNote({ x: 100, y: 100 })
    const app = await bootApp({
      chromeLocal: { notes: [note], version: NOW - DAY },
      localStorage: { last_clear_trash: NOW },
    })
    Object.defineProperty(document.documentElement, 'clientWidth', { configurable: true, value: 1000 })
    Object.defineProperty(document.documentElement, 'clientHeight', { configurable: true, value: 600 })
    window.dispatchEvent(new window.Event('resize'))

    await app.mouse('mousedown', `#noteid_${note.id} .note-controls`, { clientX: 110, clientY: 110 })
    await app.mouse('mouseup', null, { clientX: 5000, clientY: 5000 })

    expect(app.storedNotes()[0]).toMatchObject({ x: 1000, y: 600 })
  })
})
