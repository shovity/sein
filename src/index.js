import wallpaper from './wallpaper'
import emitter from './core/emitter'
import storage from './core/storage'
import logger from './core/logger'
import preload from './core/preload'
import util from './core/util'
import noter from './noter'
import bookmark from './bookmark'
import './waver'
import './setting'
import './menu'
import './palette'

const viewport = () => ({
  w_w: document.documentElement.clientWidth,
  w_h: document.documentElement.clientHeight,
})

window.holder = {
  ...viewport(),

  // Text expansion in notes: typing `code` (a regex) is replaced by `value`, `$` by each captured group.
  code_tables: [
    { code: 'date==', value: new Date().toLocaleDateString() },
    { code: 'time==', value: new Date().toLocaleTimeString() },
    { code: 'now==', value: new Date().toLocaleString() },
    { code: 'name_(.+?)==', value: 'Hi sir, $ <3' },
  ],
}

window.addEventListener('resize', () => Object.assign(holder, viewport()))

// Starts the storage reads, unless the head script already did.
preload()

window.wall_video.addEventListener('playing', () => util.mark('sein:video-playing'), { once: true })

wallpaper.boot()
noter.boot()
bookmark.boot()
emitter.click()

// The number of workspaces is fixed now (core/workspaces.js): the key it was set by goes.
const config = { log_level: 'error', ...storage.config }
delete config.number_of_workspace
storage.config = config

// A tab never opens on the trash.
if (storage.workspace === -1) {
  storage.workspace = 0
}

logger.log_level = storage.config.log_level
