import { describe, it, expect, vi } from 'vitest'
import { bootApp } from './helpers/bootApp'
import { makeNote, NOW, DAY } from './helpers/fixtures'

describe('app boot', () => {
  it('boots with empty storage and merges default config', async () => {
    const app = await bootApp()

    expect(app.ls('config')).toEqual({ log_level: 'error', number_of_workspace: 2 })
    expect(document.querySelector('#btn_switch_workspace').innerHTML).toBe('0')
    expect(app.renderedNoteIds()).toEqual([])
  })

  it('keeps existing config values when merging defaults', async () => {
    const app = await bootApp({ localStorage: { config: { number_of_workspace: 3, sync_url: '' } } })

    expect(app.ls('config')).toEqual({ log_level: 'error', number_of_workspace: 3, sync_url: '' })
  })

  it('renders notes of workspace 0 from chrome.storage.local', async () => {
    const a = makeNote()
    const b = makeNote({ workspace: 1 })
    const app = await bootApp({ chromeLocal: { notes: [a, b], version: NOW - DAY } })

    expect(app.renderedNoteIds()).toEqual([a.id])
  })

  describe('storage reads and timings', () => {
    const readsOf = (chrome) => vi.spyOn(chrome.storage.local, 'get')
    const perfMarks = (debug) =>
      debug.mock.calls.filter((args) => args.includes('perf:')).map((args) => args[args.indexOf('perf:') + 1])

    // Each get, with whether the note was on the board when it was made.
    const getsBeforeRender = (chrome, id) => {
      const calls = []
      const get = chrome.storage.local.get.bind(chrome.storage.local)
      vi.spyOn(chrome.storage.local, 'get').mockImplementation((keys, cb) => {
        calls.push({ keys, rendered: Boolean(document.getElementById(`noteid_${id}`)) })
        return get(keys, cb)
      })
      return calls
    }

    it('boot issues exactly one `get` before the first render', async () => {
      const note = makeNote()
      let calls
      const app = await bootApp({
        chromeLocal: { [`note_${note.id}`]: note },
        beforeImport: (chrome) => (calls = getsBeforeRender(chrome, note.id)),
      })

      expect(app.renderedNoteIds()).toEqual([note.id])
      expect(calls.filter((call) => !call.rendered)).toEqual([{ keys: null, rendered: false }])
    })

    it('boot issues exactly one `get` before the first render with an index', async () => {
      const note = makeNote()
      let calls
      const app = await bootApp({
        chromeLocal: { [`note_${note.id}`]: note },
        localStorage: { [`i:${note.id}`]: { w: 0, u: note.updatedAt } },
        beforeImport: (chrome) => (calls = getsBeforeRender(chrome, note.id)),
      })

      expect(app.renderedNoteIds()).toEqual([note.id])
      expect(calls.filter((call) => !call.rendered)).toEqual([
        { keys: ['wallpapers', `note_${note.id}`], rendered: false },
      ])
    })

    it('boot reads chrome.storage.local once with a legacy wallpaper cache', async () => {
      let get
      const app = await bootApp({
        localStorage: { wallpapers: [{ url: 'img/w0.jpg', video: 0, active: true }] },
        chromeLocal: {
          wallpapers: [{ url: 'img/w0.jpg', video: 0, active: true }],
          wallpaper_videos_0: 'video/w0.mp4',
        },
        beforeImport: (chrome) => (get = readsOf(chrome)),
      })

      // Besides the boot read, only the migration's read of the wallpaper metadata right before it writes it.
      expect(get.mock.calls.map(([keys]) => keys).filter((keys) => keys !== 'wallpapers')).toHaveLength(1)
      expect(get.mock.calls.length).toBeLessThanOrEqual(2)
      expect(app.chrome.storage.local.data.wallpaper_videos_0).toBeUndefined()
    })

    it('boot reads chrome.storage.local once without a wallpaper cache', async () => {
      let get
      await bootApp({
        chromeLocal: { wallpapers: [{ url: 'img/w0.jpg', video: 'video/w0.mp4', active: true }] },
        beforeImport: (chrome) => (get = readsOf(chrome)),
      })

      expect(get).toHaveBeenCalledTimes(1)
      expect(document.querySelector('#wall_video source').getAttribute('src')).toBe('video/w0.mp4')
    })

    it('debug log reports boot marks', async () => {
      const debug = vi.spyOn(console, 'debug').mockImplementation(() => {})
      await bootApp({ localStorage: { config: { log_level: 'debug' } } })

      expect(perfMarks(debug)).toEqual(expect.arrayContaining(['sein:start', 'sein:notes-data', 'sein:notes-rendered']))
    })

    it('a normal boot with log_level error emits no perf lines', async () => {
      const debug = vi.spyOn(console, 'debug').mockImplementation(() => {})
      await bootApp({ localStorage: { config: { log_level: 'error' } } })

      expect(perfMarks(debug)).toEqual([])
    })

    it('marks the first playing event of the wallpaper video', async () => {
      const debug = vi.spyOn(console, 'debug').mockImplementation(() => {})
      await bootApp({ localStorage: { config: { log_level: 'debug' } } })

      document.querySelector('#wall_video').dispatchEvent(new window.Event('playing'))
      document.querySelector('#wall_video').dispatchEvent(new window.Event('playing'))

      expect(perfMarks(debug).filter((name) => name === 'sein:video-playing')).toHaveLength(1)
    })
  })
})
