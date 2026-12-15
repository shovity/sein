import { describe, it, expect } from 'vitest'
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
})
