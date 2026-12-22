// What the settings panel shows (src/setting.js draws it): sections of rows, in order.
//
// A row is `{ key, type, label, hint?, icon? }`, plus by type:
// - text, secret: an input, saved on `change` (blur or Enter). `placeholder`.
// - select: segmented buttons, `options` (values), saved on click or with ←/→.
// - toggle: a switch, saved on click, Enter or ←/→.
// - number: a stepper, `min`, `max`, `step` (1), saved on click or with ←/→.
// - action: the whole row is a button: a click (or Enter) emits `emit` (an event of core/event.js).
// - custom: `render(row)` fills the row itself (and may return an `update` function, called when the config changes).
//
// Rows of a config key read and write `storage.config[key]`. `get()` and `set(value, controls)` replace that;
// `controls.value(key)` reads another row's control as it is now (saved or not). `hint` may be a function, called on
// every render. A setting is added here, not in index.html.
import storage from './core/storage'
import logger from './core/logger'

const icon = (paths) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`

const ICONS = {
  sync: icon('<path d="M4 12a8 8 0 0 1 14-5.3M20 12a8 8 0 0 1-14 5.3"/><path d="M18 3v4h-4M6 21v-4h4"/>'),
  lock: icon('<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>'),
  download: icon('<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>'),
  upload: icon('<path d="M12 20V9M7 14l5-5 5 5M5 4h14"/>'),
  log: icon('<path d="M4 6h16M4 12h10M4 18h6"/>'),
  code: icon('<path d="M8 6l-6 6 6 6M16 6l6 6-6 6"/>'),
}

// storage.config.sync_url is `<url>#<secret>` (see noter.js); empty when sync is off.
const syncParts = () => {
  const value = storage.config?.sync_url || ''
  const hash = value.indexOf('#')

  return hash < 0 ? { url: value, secret: '' } : { url: value.slice(0, hash), secret: value.slice(hash + 1) }
}

const setSyncUrl = (url, secret) => {
  url = url.trim()
  storage.config = { ...storage.config, sync_url: url ? (secret ? `${url}#${secret}` : url) : '' }
}

const MINUTE = 60 * 1000

const ago = (time) => {
  if (!time) {
    return 'never'
  }

  const minutes = Math.floor((Date.now() - time) / MINUTE)

  if (minutes < 1) {
    return 'just now'
  }

  if (minutes < 60) {
    return `${minutes} min ago`
  }

  if (minutes < 48 * 60) {
    return `${Math.floor(minutes / 60)} h ago`
  }

  return new Date(time).toLocaleDateString()
}

const syncHint = () =>
  syncParts().url
    ? `Last push ${ago(+storage.push_date)} · last pull ${ago(+storage.pull_date)}`
    : 'Off: notes stay in this browser'

export const LOG_LEVELS = ['error', 'warning', 'info', 'debug']

// `wallpaper` and `config` are drawn by setting.js (custom rows).
export default [
  {
    id: 'wallpaper',
    label: 'Wallpaper',
    rows: [{ key: 'wallpapers', type: 'custom' }],
  },
  {
    id: 'sync',
    label: 'Sync',
    rows: [
      {
        key: 'sync_server',
        type: 'text',
        label: 'Server',
        icon: ICONS.sync,
        hint: syncHint,
        placeholder: 'https://…',
        get: () => syncParts().url,
        set: (url, controls) => setSyncUrl(url, controls.value('sync_secret')),
      },
      {
        key: 'sync_secret',
        type: 'secret',
        label: 'Secret',
        icon: ICONS.lock,
        hint: 'Sent as the X-Secret header',
        get: () => syncParts().secret,
        set: (secret, controls) => setSyncUrl(controls.value('sync_server'), secret),
      },
    ],
  },
  {
    id: 'data',
    label: 'Data',
    rows: [
      {
        key: 'backup',
        type: 'action',
        label: 'Backup data',
        icon: ICONS.download,
        hint: 'Notes, wallpapers, images and settings in one file',
        emit: 'setting_backup',
      },
      {
        key: 'restore',
        type: 'action',
        label: 'Restore from file',
        icon: ICONS.upload,
        hint: 'Replaces everything here with the backup, then reloads',
        emit: 'setting_restore',
      },
    ],
  },
  {
    id: 'advanced',
    label: 'Advanced',
    rows: [
      {
        key: 'log_level',
        type: 'select',
        label: 'Log level',
        icon: ICONS.log,
        options: LOG_LEVELS,
        set: (level) => {
          storage.config = { ...storage.config, log_level: level }
          logger.log_level = level
        },
      },
      { key: 'config', type: 'custom', label: 'Raw config (JSON)', icon: ICONS.code },
    ],
  },
]
