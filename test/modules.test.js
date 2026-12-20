import { describe, it, expect, vi, afterEach } from 'vitest'
import { bootApp, stubFilePicker } from './helpers/bootApp'
import { cloneReads } from './helpers/fakeIndexedDB'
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

const DEFAULT_META = [
  { url: 'img/w0.jpg', video: 'video/w0.mp4', active: true },
  { url: 'img/w1.jpg', video: 'video/w1.mp4' },
  { url: 'img/w2.jpg', video: 'video/w2.mp4' },
]
const PLACEHOLDER_META = { url: 'img/placeholder.png', editbale: true }
const W0 = { slot: 0, url: 'img/w0.jpg', video: 'video/w0.mp4', active: true }

const bytesOf = (blob) =>
  new Promise((resolve) => {
    const reader = new window.FileReader()
    reader.onload = () => resolve(new window.Uint8Array(reader.result))
    reader.readAsArrayBuffer(blob)
  })

// Same way the old app encoded an upload.
const dataUrlOf = (bytes, type) => `data:${type};base64,${btoa(String.fromCharCode(...bytes))}`

const objectUrlOf = (app, blob) => [...app.objectUrls].find(([, value]) => value === blob)[0]

describe('wallpaper', () => {
  it('first boot seeds wallpapers and shows the active one', async () => {
    const app = await bootApp()
    const data = app.chrome.storage.local.data

    expect(data.wallpapers).toHaveLength(12)
    expect(data.wallpapers.slice(0, 3)).toEqual(DEFAULT_META)
    expect(data.wallpapers.slice(3)).toEqual(Array(9).fill(PLACEHOLDER_META))
    expect(Object.keys(data).filter((key) => key.startsWith('wallpaper_videos_'))).toEqual([])
    expect(app.ls('wallpapers')).toEqual([W0])
    expect(document.querySelector('#wall').style.backgroundImage).toContain('img/w0.jpg')
    // No timers advanced: the video source is set at once.
    expect(document.querySelector('#wall_video source').getAttribute('src')).toBe('video/w0.mp4')
    expect(document.querySelector('#wall_video source').getAttribute('type')).toBe('video/mp4')
  })

  it('boot shows a user slot from IndexedDB', async () => {
    const image = new window.Blob(['img'], { type: 'image/png' })
    const video = new window.Blob(['vid'], { type: 'video/webm' })
    const app = await bootApp({
      localStorage: { wallpapers: [{ slot: 3, media: true, active: true }] },
      chromeLocal: { wallpapers: [...DEFAULT_META, { media: true, editbale: true, active: true }] },
      media: { 3: { image, video } },
    })

    expect(document.querySelector('#wall').style.backgroundImage).toContain(objectUrlOf(app, image))
    const source = document.querySelector('#wall_video source')
    expect(source.getAttribute('src')).toBe(objectUrlOf(app, video))
    expect(source.getAttribute('type')).toBe('video/webm')
  })

  it('missing media re-picks another slot', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(Math, 'random').mockReturnValue(0)
    const app = await bootApp({
      localStorage: { wallpapers: [{ slot: 3, media: true, active: true }, W0] },
      chromeLocal: { wallpapers: [...DEFAULT_META, { media: true, editbale: true, active: true }] },
    })

    expect(document.querySelector('#wall').style.backgroundImage).toContain('img/w0.jpg')
    expect(app.chrome.storage.local.data.wallpapers[3].active).toBe(false)
    expect(app.ls('wallpapers')).toEqual([W0])
    expect(errors).toHaveBeenCalledTimes(1)
  })

  it('keeps stored metadata when the localStorage cache is missing', async () => {
    const image = new window.Blob(['img'], { type: 'image/png' })
    const wallpapers = [...DEFAULT_META, { media: true, editbale: true, active: true }]
    const app = await bootApp({ chromeLocal: { wallpapers }, media: { 3: { image, video: null } } })

    expect(app.chrome.storage.local.data.wallpapers).toEqual(wallpapers)
    expect(app.ls('wallpapers')).toEqual(
      [W0, { slot: 3, media: true, editbale: true, active: true }].filter((w) => w.active),
    )
    expect(app.idb.get(3).image).toBe(image)
  })

  describe('migration', () => {
    const image = new window.Uint8Array([137, 80, 78, 71, 1, 2, 3])
    const video = new window.Uint8Array([0, 0, 0, 24, 102, 116, 121, 112, 255])

    const legacyLocal = () => ({
      wallpapers: [
        { url: 'img/w0.jpg', video: 0, active: true },
        { url: 'img/w1.jpg', video: 1 },
        { url: 'img/w2.jpg', video: 2 },
        { url: dataUrlOf(image, 'image/png'), video: 3, active: true },
        ...Array(8).fill(PLACEHOLDER_META),
      ],
      wallpaper_videos_0: 'video/w0.mp4',
      wallpaper_videos_1: 'video/w1.mp4',
      wallpaper_videos_2: 'video/w2.mp4',
      wallpaper_videos_3: dataUrlOf(video, 'video/mp4'),
    })

    const legacyCache = () => [
      { url: 'img/w0.jpg', video: 0, active: true },
      { url: dataUrlOf(image, 'image/png'), video: 3, active: true },
    ]

    it('boot migrates legacy wallpapers', async () => {
      vi.spyOn(Math, 'random').mockReturnValue(0)
      const app = await bootApp({ localStorage: { wallpapers: legacyCache() }, chromeLocal: legacyLocal() })
      const data = app.chrome.storage.local.data

      expect(data.wallpapers[0]).toEqual({ url: 'img/w0.jpg', video: 'video/w0.mp4', active: true })
      expect(data.wallpapers[1]).toEqual({ url: 'img/w1.jpg', video: 'video/w1.mp4' })
      expect(data.wallpapers[3]).toEqual({ media: true, editbale: true, active: true })
      expect(data.wallpapers[4]).toEqual(PLACEHOLDER_META)

      const stored = app.idb.get(3)
      expect(stored.image.type).toBe('image/png')
      expect(stored.video.type).toBe('video/mp4')
      expect(await bytesOf(stored.image)).toEqual(image)
      expect(await bytesOf(stored.video)).toEqual(video)

      expect(Object.keys(data).filter((key) => key.startsWith('wallpaper_videos_'))).toEqual([])
      expect(app.ls('wallpapers')).toEqual([W0, { slot: 3, media: true, editbale: true, active: true }])
      expect(document.querySelector('#wall').style.backgroundImage).toContain('img/w0.jpg')
    })

    it('migrating again gives the same result', async () => {
      const app = await bootApp({ localStorage: { wallpapers: legacyCache() }, chromeLocal: legacyLocal() })
      const first = JSON.stringify(app.chrome.storage.local.data.wallpapers)
      const again = await bootApp({
        localStorage: { wallpapers: legacyCache() },
        chromeLocal: legacyLocal(),
        media: { 3: app.idb.get(3) },
      })

      expect(JSON.stringify(again.chrome.storage.local.data.wallpapers)).toBe(first)
    })

    it('migrates when no wallpaper is active', async () => {
      const app = await bootApp({ localStorage: { wallpapers: [] }, chromeLocal: legacyLocal() })
      const data = app.chrome.storage.local.data

      expect(Object.keys(data).filter((key) => key.startsWith('wallpaper_videos_'))).toEqual([])
      expect(data.wallpapers[3]).toEqual({ media: true, editbale: true, active: true })
      expect(await bytesOf(app.idb.get(3).image)).toEqual(image)
    })

    it('removes leftover legacy keys of a migrated cache', async () => {
      const local = {
        wallpapers: [...DEFAULT_META, { media: true, editbale: true }],
        wallpaper_videos_3: dataUrlOf(video, 'video/mp4'),
      }
      const app = await bootApp({
        localStorage: { wallpapers: [W0] },
        chromeLocal: local,
        media: { 3: { image: new window.Blob(['i']), video: null } },
      })

      expect(app.chrome.storage.local.data.wallpaper_videos_3).toBeUndefined()
      expect(app.chrome.storage.local.data.wallpapers[3]).toEqual({ media: true, editbale: true })
    })

    it('writes the blobs first, the metadata next and removes the legacy keys last', async () => {
      const order = []
      const mapSet = Map.prototype.set
      vi.spyOn(Map.prototype, 'set').mockImplementation(function (key, value) {
        if (value?.image) {
          order.push(`idb-put:${globalThis.chrome.storage.local.writes.length}`)
        }
        return mapSet.call(this, key, value)
      })
      const app = await bootApp({ localStorage: { wallpapers: legacyCache() }, chromeLocal: legacyLocal() })
      const { writes } = app.chrome.storage.local
      const metadata = writes.findIndex((w) => w.op === 'set' && w.keys.includes('wallpapers'))

      expect(order.length).toBeGreaterThan(0)
      for (const entry of order) expect(+entry.split(':')[1]).toBeLessThanOrEqual(metadata)
      expect(writes.at(-1)).toEqual({ op: 'remove', keys: expect.arrayContaining(['wallpaper_videos_3']) })
      expect(writes.filter((w) => w.op === 'remove')).toHaveLength(1)
    })

    it('a corrupt legacy data URL keeps its slot in legacy form and does not break boot', async () => {
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
      const local = legacyLocal()
      local.wallpapers[3].url = 'data:image/png;base64,%%%'
      const note = makeNote()
      const app = await bootApp({
        localStorage: { wallpapers: legacyCache() },
        chromeLocal: { ...local, notes: [note], version: NOW - DAY },
      })
      const data = app.chrome.storage.local.data

      expect(data.wallpaper_videos_3).toBe(local.wallpaper_videos_3)
      expect(data.wallpaper_videos_0).toBeUndefined()
      expect(data.wallpapers[3].url).toBe('data:image/png;base64,%%%')
      expect(data.wallpapers[3].video).toBe(3)
      expect(data.wallpapers[0]).toEqual({ url: 'img/w0.jpg', video: 'video/w0.mp4', active: true })
      expect(app.idb?.size ?? 0).toBe(0)
      expect(data[`note_${note.id}`]).toMatchObject({ id: note.id })
      expect(errors).toHaveBeenCalledTimes(1)
    })

    it('one corrupt slot does not stop the other slots from migrating', async () => {
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
      const local = legacyLocal()
      local.wallpapers[4] = { url: 'data:image/png;base64,%%%', video: 4, active: true }
      local.wallpaper_videos_4 = dataUrlOf(video, 'video/mp4')
      const app = await bootApp({ localStorage: { wallpapers: legacyCache() }, chromeLocal: local })
      const data = app.chrome.storage.local.data

      expect(data.wallpapers[3]).toEqual({ media: true, editbale: true, active: true })
      expect(await bytesOf(app.idb.get(3).image)).toEqual(image)
      expect(await bytesOf(app.idb.get(3).video)).toEqual(video)
      expect(app.idb.has(4)).toBe(false)
      expect(data.wallpapers[4]).toEqual({ url: 'data:image/png;base64,%%%', video: 4, active: true })
      expect(data.wallpaper_videos_4).toBe(local.wallpaper_videos_4)
      expect(data.wallpaper_videos_3).toBeUndefined()
      expect(data.wallpaper_videos_0).toBeUndefined()
      expect(errors).toHaveBeenCalledTimes(1)
    })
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
    expect(app.ls('wallpapers')).toEqual([W0, { slot: 1, url: 'img/w1.jpg', video: 'video/w1.mp4', active: true }])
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
    const file = new window.File(['png-bytes'], 'w.png', { type: 'image/png' })
    stubFilePicker(file)
    const edit = '[click-emit="setting_wallpaper_edit:3"]'
    const tile = document.querySelector(edit).parentElement

    await app.click(edit)
    await app.waitFor(() => app.chrome.storage.local.data.wallpapers[3].media === true)

    const { wallpapers } = app.chrome.storage.local.data
    expect(wallpapers[3]).toEqual({ media: true, editbale: true, rev: expect.any(String) })
    expect(app.idb.get(3).image).toBe(file)
    expect(app.idb.get(3).video).toBeNull()
    expect(tile.style.backgroundImage).toContain('blob:sein/')
    // The slot is not active yet, so the active cache is unchanged.
    expect(app.ls('wallpapers')).toEqual([W0])
  })

  it('settings shows user slots from IndexedDB', async () => {
    const image = new window.Blob(['img'], { type: 'image/png' })
    const app = await bootApp({
      chromeLocal: { wallpapers: [...DEFAULT_META, { media: true, editbale: true }] },
      localStorage: { wallpapers: [W0] },
      media: { 3: { image, video: null } },
    })
    const tile = '[click-emit="setting_wallpaper_toggle:3"]'

    await app.click('#btn_settings')
    await app.waitFor(() => document.querySelector(tile)?.style.backgroundImage.includes('blob:'))

    expect(document.querySelector(tile).style.backgroundImage).toContain(objectUrlOf(app, image))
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
    vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => {
      blob = b
      return 'blob:backup'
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

  const restore = async (app, backup) => {
    stubFilePicker(new window.File([JSON.stringify(backup)], 'backup.json', { type: 'application/json' }))
    // jsdom cannot reload the page; restore ends with window.location.reload().
    vi.spyOn(console, 'error').mockImplementation(() => {})
    window.alert.mockClear()

    await app.click('[click-emit="setting_restore"]')
    await app.waitFor(() => window.alert.mock.calls.length > 0)
  }

  it('backup includes IndexedDB media as data URLs', async () => {
    const image = new window.Blob(['img'], { type: 'image/png' })
    const video = new window.Blob(['vid'], { type: 'video/mp4' })
    const app = await bootApp({ media: { 3: { image, video } } })
    let blob = null
    vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => {
      blob = b
      return 'blob:backup'
    })
    vi.spyOn(window.HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})

    await app.click('[click-emit="setting_backup"]')
    await app.waitFor(() => blob)

    const data = JSON.parse(await blob.text())
    expect(data.media['3'].image).toMatch(/^data:image\/png;base64,/)
    expect(data.media['3'].video).toMatch(/^data:video\/mp4;base64,/)
  })

  it('restore replaces notes created after the backup', async () => {
    const extra = makeNote({ msg: 'after the backup' })
    const app = await bootApp({ chromeLocal: { [`note_${extra.id}`]: extra } })

    await restore(app, BACKUP_FIXTURE)

    const { data } = app.chrome.storage.local
    expect(data[`note_${extra.id}`]).toBeUndefined()
    expect(data.notes).toEqual(BACKUP_FIXTURE.local.notes)
  })

  it('restore removes the legacy notes, version and wallpaper_videos keys', async () => {
    const app = await bootApp({
      chromeLocal: { notes: [makeNote()], version: NOW, wallpaper_videos_4: 'data:video/mp4;base64,AA==' },
    })

    await restore(app, { local: { wallpapers: BACKUP_FIXTURE.local.wallpapers }, storage: {} })

    const { data } = app.chrome.storage.local
    expect(data.notes).toBeUndefined()
    expect(data.version).toBeUndefined()
    expect(data.wallpaper_videos_4).toBeUndefined()
  })

  it('restore of a notes-only backup leaves the wallpaper media alone', async () => {
    const image = new window.Blob(['img'], { type: 'image/png' })
    const wallpapers = [...BACKUP_FIXTURE.local.wallpapers]
    wallpapers[3] = { media: true, editbale: true, active: true }
    const app = await bootApp({ chromeLocal: { wallpapers }, media: { 3: { image, video: null } } })
    const notes = [makeNote({ msg: 'only notes' })]

    await restore(app, { notes })

    expect(app.idb.get(3).image).toBe(image)
    expect(app.chrome.storage.local.data.wallpapers[3]).toEqual({ media: true, editbale: true, active: true })
    expect(app.chrome.storage.local.data[`note_${notes[0].id}`]).toEqual(notes[0])
  })

  it('restore keeps a backup note whose id already exists locally', async () => {
    const local = makeNote({ msg: 'local' })
    const restored = { ...local, msg: 'restored', updatedAt: NOW - 5 * DAY }
    const app = await bootApp({ chromeLocal: { [`note_${local.id}`]: local } })

    await restore(app, { local: { [`note_${local.id}`]: restored }, storage: {} })
    await app.advance(5000)

    expect(app.chrome.storage.local.data[`note_${local.id}`]).toEqual(restored)
  })

  it('restore of a top-level notes backup writes each note under its own key', async () => {
    const app = await bootApp()
    const notes = [makeNote({ msg: 'very old' }), makeNote({ msg: 'very old 2' })]

    await restore(app, { notes })

    const { data } = app.chrome.storage.local
    for (const note of notes) {
      expect(data[`note_${note.id}`]).toEqual(note)
    }
  })

  it.each([['{}'], ['{"foo":1}'], ['[1]'], ['{"local":[]}'], ['not json']])(
    'restore of %s alerts and touches nothing',
    async (text) => {
      const note = makeNote()
      const app = await bootApp({
        chromeLocal: { [`note_${note.id}`]: note },
        media: { 5: { image: new window.Blob(['x'], { type: 'image/png' }), video: null } },
      })
      stubFilePicker(new window.File([text], 'backup.json', { type: 'application/json' }))
      vi.spyOn(console, 'error').mockImplementation(() => {})
      window.alert.mockClear()

      await app.click('[click-emit="setting_restore"]')
      await app.waitFor(() => window.alert.mock.calls.length > 0)

      expect(window.alert).toHaveBeenCalledWith('Invalid backup file')
      expect(app.chrome.storage.local.data[`note_${note.id}`]).toEqual(note)
      expect(app.idb.size).toBe(1)
    },
  )

  it('restore with a malformed media data URL touches nothing', async () => {
    const note = makeNote()
    const app = await bootApp({
      chromeLocal: { [`note_${note.id}`]: note },
      media: { 5: { image: new window.Blob(['x'], { type: 'image/png' }), video: null } },
    })
    stubFilePicker(
      new window.File(
        [JSON.stringify({ ...BACKUP_FIXTURE, media: { 3: { image: 'garbage', video: null } } })],
        'b.json',
      ),
    )
    vi.spyOn(console, 'error').mockImplementation(() => {})
    window.alert.mockClear()

    await app.click('[click-emit="setting_restore"]')
    await app.waitFor(() => window.alert.mock.calls.length > 0)

    expect(window.alert).toHaveBeenCalledWith('Invalid backup file')
    expect(app.chrome.storage.local.data[`note_${note.id}`]).toEqual(note)
    expect(app.chrome.storage.local.data.notes).toBeUndefined()
    expect(app.idb.size).toBe(1)
  })

  it('restore reports a failure after the wipe instead of completing', async () => {
    const app = await bootApp()
    vi.spyOn(app.chrome.storage.local, 'set').mockRejectedValue(new Error('quota'))

    await restore(app, BACKUP_FIXTURE)

    expect(window.alert).toHaveBeenCalledWith('Restore failed')
    expect(window.alert).not.toHaveBeenCalledWith('Restore completed')
  })

  it('restore clears media not in the backup', async () => {
    const app = await bootApp({ media: { 5: { image: new window.Blob(['x'], { type: 'image/png' }), video: null } } })

    await restore(app, BACKUP_FIXTURE)

    expect(app.idb.size).toBe(0)
  })

  it('restore writes backup media', async () => {
    const app = await bootApp()
    const media = { 3: { image: 'data:image/png;base64,aW1n', video: 'data:video/mp4;base64,dmlk' } }

    await restore(app, { ...BACKUP_FIXTURE, media })

    const stored = app.idb.get(3)
    expect(stored.image.type).toBe('image/png')
    expect(stored.video.type).toBe('video/mp4')
  })

  const PNG_DATA_URL =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='

  const sha256 = async (blob) => {
    const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
  }

  it('backup includes images as data URLs and leaves out the i: keys', async () => {
    const image = new window.Blob(['img'], { type: 'image/png' })
    const app = await bootApp({ images: { h1: { blob: image, at: 1 } }, rawLocalStorage: { 'i:1': '{"w":0}' } })
    let blob = null
    vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => {
      blob = b
      return 'blob:backup'
    })
    vi.spyOn(window.HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})

    await app.click('[click-emit="setting_backup"]')
    await app.waitFor(() => blob)

    const data = JSON.parse(await blob.text())
    expect(data.images).toEqual({ h1: 'data:image/png;base64,aW1n' })
    expect(data.storage['i:1']).toBeUndefined()
    expect(data.storage.config).toBe(window.localStorage.config)
  })

  it('restore replaces images', async () => {
    const app = await bootApp({
      images: { stale: { blob: new window.Blob(['x'], { type: 'image/png' }), at: 1 } },
      rawLocalStorage: { 'i:5': '{"w":0}' },
    })
    const hash = await sha256(
      new window.Blob([Uint8Array.from(atob(PNG_DATA_URL.split(',')[1]), (c) => c.charCodeAt(0))]),
    )

    await restore(app, {
      ...BACKUP_FIXTURE,
      storage: { ...BACKUP_FIXTURE.storage, 'i:7': '{"w":1}' },
      images: { [hash]: PNG_DATA_URL },
    })

    expect(window.alert).toHaveBeenCalledWith('Restore completed')
    expect([...app.images.keys()]).toEqual([hash])
    expect(app.images.get(hash).blob.type).toBe('image/png')
    expect(window.localStorage['i:5']).toBeUndefined()
    expect(window.localStorage['i:7']).toBeUndefined()
  })

  it('restore of a notes-only backup keeps images', async () => {
    const image = new window.Blob(['x'], { type: 'image/png' })
    const app = await bootApp({ images: { h1: { blob: image, at: 1 } } })

    await restore(app, { notes: [makeNote({ msg: 'only notes' })] })

    expect(window.alert).toHaveBeenCalledWith('Restore completed')
    expect(app.images.get('h1').blob).toBe(image)
  })

  it('restore stores the images before it writes the notes', async () => {
    const hash = await sha256(
      new window.Blob([Uint8Array.from(atob(PNG_DATA_URL.split(',')[1]), (c) => c.charCodeAt(0))]),
    )
    const note = makeNote({ msg: `<img data-img="${hash}">` })
    const app = await bootApp()
    const { local } = app.chrome.storage
    const original = local.set
    const seen = []

    vi.spyOn(local, 'set').mockImplementation((items, cb) => {
      if (Object.keys(items).some((key) => key.startsWith('note_'))) {
        seen.push(app.images?.has(hash) ?? false)
      }
      return original(items, cb)
    })

    await restore(app, { local: { [`note_${note.id}`]: note }, storage: {}, images: { [hash]: PNG_DATA_URL } })
    await restore(app, { notes: [{ ...note, id: '42' }], images: { [hash]: PNG_DATA_URL } })

    expect(window.alert).toHaveBeenCalledWith('Restore completed')
    expect(seen).toEqual([true, true])
  })

  it('restore with a malformed image data URL touches nothing', async () => {
    const image = new window.Blob(['x'], { type: 'image/png' })
    const note = makeNote()
    const app = await bootApp({ chromeLocal: { [`note_${note.id}`]: note }, images: { h1: { blob: image, at: 1 } } })

    await restore(app, { ...BACKUP_FIXTURE, images: { h2: 'garbage' } })

    expect(window.alert).toHaveBeenCalledWith('Invalid backup file')
    expect(app.chrome.storage.local.data[`note_${note.id}`]).toEqual(note)
    expect(app.images.get('h1').blob).toBe(image)
  })

  it('restore of media without a video stores null', async () => {
    const app = await bootApp()

    await restore(app, { storage: {}, media: { 2: { image: 'data:image/png;base64,aW1n', video: null } } })

    expect(app.idb.get(2).video).toBeNull()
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

describe('wallpaper images are fitted to the maximized window', () => {
  let draws
  let encode

  // jsdom has no canvas or createImageBitmap: stub them (a Blob carries its pixel size in `dims`).
  const stubImaging = ({ availWidth = 1920, availHeight = 1040, ratio = 1 } = {}) => {
    draws = []
    encode = () => new window.Blob(['webp'], { type: 'image/webp' })

    vi.stubGlobal('createImageBitmap', async (blob) => ({ ...blob.dims, close() {} }))
    vi.spyOn(window.HTMLCanvasElement.prototype, 'getContext').mockImplementation(function () {
      return { drawImage: (...args) => draws.push({ args, canvas: [this.width, this.height] }) }
    })
    vi.spyOn(window.HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback) => callback(encode()))
    vi.stubGlobal('screen', { availWidth, availHeight })
    vi.stubGlobal('devicePixelRatio', ratio)
  }

  const imageOf = (width, height, type = 'image/png') => {
    const blob = new window.Blob(['original'], { type })
    blob.dims = { width, height }
    return blob
  }

  afterEach(() => {
    cloneReads.on = false
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  const upload = async (app, file) => {
    await app.click('#btn_settings')
    stubFilePicker(file)
    await app.click('[click-emit="setting_wallpaper_edit:3"]')
    await app.waitFor(() => app.chrome.storage.local.data.wallpapers[3].media === true)
  }

  it('uploaded image is cropped to the maximized window and stored as webp', async () => {
    stubImaging()
    const app = await bootApp()
    const file = imageOf(4000, 2000)

    await upload(app, file)

    const sw = (2000 * 1920) / 1040
    const [source, sx, sy, sw2, sh, dx, dy, dw, dh] = draws.at(-1).args
    expect(source).toMatchObject({ width: 4000, height: 2000 })
    expect([sx, sy, sw2, sh]).toEqual([(4000 - sw) / 2, 0, sw, 2000])
    expect([dx, dy, dw, dh]).toEqual([0, 0, 1920, 1040])
    expect(app.idb.get(3).image.type).toBe('image/webp')
    expect(app.chrome.storage.local.data.wallpapers[3]).toEqual({
      media: true,
      editbale: true,
      fit: '1920x1040',
      rev: expect.any(String),
    })
  })

  it('small image is kept as it is, not re-encoded', async () => {
    stubImaging()
    const app = await bootApp()
    const file = imageOf(800, 600)

    await upload(app, file)

    expect(draws).toEqual([])
    expect(app.idb.get(3).image).toBe(file)
    expect(app.chrome.storage.local.data.wallpapers[3].fit).toBe('kept')
  })

  it('an image whose webp is not smaller is kept as it is', async () => {
    stubImaging()
    encode = () => new window.Blob(['a much larger webp'], { type: 'image/webp' })
    const app = await bootApp()
    const file = imageOf(4000, 2000)

    await upload(app, file)

    expect(app.idb.get(3).image).toBe(file)
    expect(app.chrome.storage.local.data.wallpapers[3].fit).toBe('kept')
  })

  it('a zoomed-out page (devicePixelRatio below 1) fits at ratio 1', async () => {
    stubImaging({ ratio: 0.8 })
    const app = await bootApp()

    await upload(app, imageOf(4000, 2000))

    const [, , , , , , , dw, dh] = draws.at(-1).args
    expect([dw, dh]).toEqual([1920, 1040])
    expect(app.chrome.storage.local.data.wallpapers[3].fit).toBe('1920x1040')
  })

  it.each(['image/gif', 'image/svg+xml'])('uploaded %s is stored as it is', async (type) => {
    stubImaging()
    const decode = vi.fn(async (blob) => ({ ...blob.dims, close() {} }))
    vi.stubGlobal('createImageBitmap', decode)
    const app = await bootApp()
    const file = imageOf(4000, 2000, type)

    await upload(app, file)

    expect(decode).not.toHaveBeenCalled()
    expect(app.idb.get(3).image).toBe(file)
    expect(app.chrome.storage.local.data.wallpapers[3].fit).toBe('kept')
  })

  it('an upload the browser cannot convert stores the original, marked failed', async () => {
    stubImaging()
    encode = () => null
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const app = await bootApp()
    const file = imageOf(4000, 2000)

    await upload(app, file)

    expect(window.alert).not.toHaveBeenCalled()
    expect(app.idb.get(3).image).toBe(file)
    expect(app.chrome.storage.local.data.wallpapers[3].fit).toBe('failed')
  })

  const seeded = (image, video = null, extra = {}) => ({
    chromeLocal: { wallpapers: [...DEFAULT_META, { media: true, editbale: true, active: true, ...extra }] },
    localStorage: { wallpapers: [W0, { slot: 3, media: true, editbale: true, active: true }] },
    media: { 3: { image, video } },
  })

  it('existing user slot is converted once in the background', async () => {
    stubImaging()
    const original = imageOf(4000, 2000)
    const video = new window.Blob(['video'], { type: 'video/mp4' })
    const app = await bootApp(seeded(original, video))

    await app.waitFor(() => app.chrome.storage.local.data.wallpapers[3].fit === '1920x1040')

    expect(app.idb.get(3).image.type).toBe('image/webp')
    expect(app.idb.get(3).video).toBe(video)

    const converted = app.idb.get(3)
    const again = await bootApp({ ...seeded(converted.image, video, { fit: '1920x1040' }) })
    await again.flush()

    expect(draws).toHaveLength(1)
    expect(again.idb.get(3).image).toBe(converted.image)
  })

  it('conversion failure keeps the original', async () => {
    stubImaging()
    encode = () => null
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const original = imageOf(4000, 2000)
    const app = await bootApp(seeded(original))

    await app.waitFor(() => error.mock.calls.length > 0)

    expect(app.idb.get(3).image).toBe(original)
    expect(app.chrome.storage.local.data.wallpapers[3].fit).toBe('failed')
  })

  it.each(['image/gif', 'image/svg+xml'])('an existing %s slot is marked kept, never converted', async (type) => {
    stubImaging()
    const original = imageOf(4000, 2000, type)
    const app = await bootApp(seeded(original))

    await app.waitFor(() => app.chrome.storage.local.data.wallpapers[3].fit === 'kept')

    expect(draws).toEqual([])
    expect(app.idb.get(3).image).toBe(original)
  })

  it('an existing slot that already fits is marked kept and not rewritten', async () => {
    stubImaging()
    const original = imageOf(1280, 720)
    const app = await bootApp(seeded(original))

    await app.waitFor(() => app.chrome.storage.local.data.wallpapers[3].fit === 'kept')

    expect(draws).toEqual([])
    expect(app.idb.get(3).image).toBe(original)
  })

  it('a storage error leaves the slot unmarked, so a later boot converts it', async () => {
    stubImaging()
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const original = imageOf(4000, 2000)
    const failOpen = () =>
      vi.spyOn(indexedDB, 'open').mockImplementation(() => {
        const request = { error: new Error('open failed') }
        queueMicrotask(() => request.onerror?.({ target: request }))
        return request
      })
    const first = await bootApp({ ...seeded(original), beforeImport: failOpen })

    await first.waitFor(() => error.mock.calls.length > 0)
    await first.flush()

    expect(first.chrome.storage.local.data.wallpapers[3].fit).toBeUndefined()
    expect(first.idb.get(3).image).toBe(original)

    const second = await bootApp(seeded(original))
    await second.waitFor(() => second.chrome.storage.local.data.wallpapers[3].fit === '1920x1040')
  })

  it('a failing slot does not block the next one', async () => {
    stubImaging()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const bad = imageOf(4000, 2000)
    const good = imageOf(3000, 2000)
    const wallpapers = [...DEFAULT_META, { media: true, editbale: true, active: true }, { media: true, editbale: true }]
    const options = (media, chromeLocal) => ({ chromeLocal, localStorage: { wallpapers: [W0] }, media })
    const decode = async (blob) => {
      if (blob === bad) {
        throw new Error('corrupt image')
      }
      return { ...blob.dims, close() {} }
    }
    vi.stubGlobal('createImageBitmap', decode)

    const first = await bootApp(
      options({ 3: { image: bad, video: null }, 4: { image: good, video: null } }, { wallpapers }),
    )
    await first.waitFor(() => first.chrome.storage.local.data.wallpapers[3].fit === 'failed')

    expect(first.idb.get(3).image).toBe(bad)
    expect(first.chrome.storage.local.data.wallpapers[4].fit).toBeUndefined()

    const second = await bootApp(options(Object.fromEntries(first.idb), first.chrome.storage.local.data))
    await second.waitFor(() => second.chrome.storage.local.data.wallpapers[4].fit === '1920x1040')

    expect(second.idb.get(3).image).toBe(bad)
    expect(second.idb.get(4).image.type).toBe('image/webp')
  })

  it('converts a slot when every read returns a fresh copy of the Blobs', async () => {
    stubImaging()
    cloneReads.on = true
    const app = await bootApp(seeded(imageOf(4000, 2000)))

    await app.waitFor(() => app.chrome.storage.local.data.wallpapers[3].fit === '1920x1040')

    expect(app.idb.get(3).image.type).toBe('image/webp')
  })

  describe('a slot changed while its image is converted', () => {
    // `fail` makes the pending decode reject instead of resolve.
    const run = async (change, fail = false) => {
      stubImaging()
      cloneReads.on = true
      vi.spyOn(console, 'error').mockImplementation(() => {})
      let settle
      vi.stubGlobal(
        'createImageBitmap',
        (blob) =>
          new Promise((resolve, reject) => {
            settle = () => (fail ? reject(new Error('corrupt')) : resolve({ ...blob.dims, close() {} }))
          }),
      )
      const app = await bootApp(seeded(imageOf(4000, 2000)))
      await app.waitFor(() => settle)

      change(app)
      settle()
      await app.flush()
      await app.flush()
      return app
    }

    // What an upload does: new media and a new rev, here with an image of the same size and type as the old one.
    const reupload = (app, replacement) => {
      app.idb.set(3, { image: replacement, video: null })
      app.chrome.storage.local.data.wallpapers[3] = { media: true, editbale: true, active: true, rev: 'new' }
    }

    it('keeps a re-uploaded image and its metadata', async () => {
      const replacement = new window.Blob(['original'], { type: 'image/png' })
      const app = await run((app) => reupload(app, replacement))

      expect(app.idb.get(3).image).toBe(replacement)
      expect(app.chrome.storage.local.data.wallpapers[3]).toEqual({
        media: true,
        editbale: true,
        active: true,
        rev: 'new',
      })
    })

    it('does not mark a re-uploaded slot as failed', async () => {
      const replacement = new window.Blob(['original'], { type: 'image/png' })
      const app = await run((app) => reupload(app, replacement), true)

      expect(app.idb.get(3).image).toBe(replacement)
      expect(app.chrome.storage.local.data.wallpapers[3].fit).toBeUndefined()
    })

    it('does not bring back a cleared slot', async () => {
      const app = await run((app) => {
        app.idb.delete(3)
        app.chrome.storage.local.data.wallpapers[3] = PLACEHOLDER_META
      })

      expect(app.idb.has(3)).toBe(false)
      expect(app.chrome.storage.local.data.wallpapers[3]).toEqual(PLACEHOLDER_META)
    })
  })
})
