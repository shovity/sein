export const NOW = Date.UTC(2026, 11, 15, 12, 0, 0)
export const DAY = 864e5
export const SYNC_URL = 'https://sync.test/api#s3cret'

let nextId = 1000

// Note ids must be numeric strings: the app uses `+id` when dragging a note.
export const makeNote = (overrides = {}) => ({
  id: String(nextId++),
  msg: 'note',
  x: 100,
  y: 100,
  w: 300,
  h: 100,
  workspace: 0,
  status: 'default',
  updatedAt: NOW - DAY,
  ...overrides,
})

export const resetNoteIds = () => {
  nextId = 1000
}

// Same shape as a real backup file (setting_backup): `storage` values are raw localStorage strings.
export const BACKUP_FIXTURE = {
  local: {
    notes: [
      {
        id: '1765000000001',
        msg: 'restored one',
        x: 10,
        y: 10,
        w: 300,
        h: 100,
        workspace: 0,
        status: 'default',
        updatedAt: NOW - 2 * DAY,
      },
      {
        id: '1765000000002',
        msg: 'restored trash',
        x: 20,
        y: 20,
        w: 300,
        h: 100,
        workspace: -1,
        status: 'primary',
        updatedAt: NOW - 2 * DAY,
        removeAt: NOW - 2 * DAY,
      },
    ],
    version: NOW - DAY,
    wallpapers: [
      { url: 'img/w0.jpg', video: 0, active: true },
      { url: 'img/w1.jpg', video: 1 },
      { url: 'img/w2.jpg', video: 2 },
    ],
    wallpaper_videos_0: 'video/w0.mp4',
    wallpaper_videos_1: 'video/w1.mp4',
    wallpaper_videos_2: 'video/w2.mp4',
  },
  storage: {
    'config': '{"log_level":"error","number_of_workspace":3}',
    'workspace': '0',
    'pull_date': String(NOW - DAY),
    'push_date': String(NOW - DAY),
    'last_clear_trash': String(NOW - DAY),
    'wallpapers': '[{"url":"img/w0.jpg","video":0,"active":true}]',
    'bookmark:parent:tools-5': '"close"',
  },
}
