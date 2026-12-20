import storage from './core/storage'
import event from './core/event'
import noter from './noter'
import wallpaper from './wallpaper'
import media from './core/media'
import images from './core/images'
import logger from './core/logger'
import fitImage, {
  targetSize,
  isValidSize,
  canFitBlob,
  fitKey,
  keepsOriginal,
  FIT_KEPT,
  FIT_FAILED,
} from './core/fitImage'
import { blobToDataUrl, dataUrlToBlob } from './core/dataUrl'

const SLOTS = 12
const PER_ROW = 6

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

const wallpaperPreview = (style, className = 'settings-wall-pre', attributes = '', inner = '') => `
    <div class="${className}" style="${style}" ${attributes}>${inner}</div>`

// Image of a preview tile: user slots come from IndexedDB, the others are files of the extension.
const previewUrl = (wall, value) =>
  wall.media ? (value ? URL.createObjectURL(value.image) : 'img/placeholder.png') : wall.url

setting.render = () => {
  const walW = Math.floor(window.settings_wallpapers.clientWidth / PER_ROW - 11)
  const walH = Math.floor((walW * holder.w_h) / holder.w_w)
  const size = `width: ${walW}px; height: ${walH}px;`

  // Placeholders until the wallpapers are read.
  window.settings_wallpapers.innerHTML = wallpaperPreview(`${size} background-image: url(/img/placeholder.png)`).repeat(
    SLOTS,
  )

  chrome.storage.local.get('wallpapers', async ({ wallpapers }) => {
    let stored = new Map()

    if (wallpapers.some((wall) => wall.media)) {
      try {
        stored = await media.all()
      } catch (error) {
        logger.error('Cannot read wallpapers from IndexedDB', error)
      }
    }

    window.settings_wallpapers.innerHTML = wallpapers
      .map((wall, index) =>
        wallpaperPreview(
          `${size} background-image: url(${previewUrl(wall, stored.get(index))})`,
          wall.active ? 'settings-wall-pre active' : 'settings-wall-pre',
          `click-emit="setting_wallpaper_toggle:${index}"`,
          wall.editbale ? `<span click-emit="setting_wallpaper_edit:${index}">EDIT</span>` : '',
        ),
      )
      .join('')
  })

  window.setting_config_input.value = JSON.stringify(storage.config, null, 2)
}

setting.toggle = (state = !setting.isOpen) => {
  setting.isOpen = state
  window.setting_box.classList.toggle('hidden', !state)

  if (state) {
    setting.render()
  }
}

// Store the picture (and video, or null) of wallpaper slot `index`, then point its metadata at it and show it on its
// preview. The metadata changes only after the Blobs are written.
// `fit` ('<w>x<h>') marks an image already cropped and compressed to that size; 'kept' and 'failed' mark an original
// that stays as it is.
const saveWallpaper = async (index, value, preview, fit) => {
  await media.put(index, value)

  const { wallpapers } = await chrome.storage.local.get('wallpapers')
  const { active } = wallpapers[index]

  // `rev` stamps this upload: a background conversion of the previous image checks it before it writes.
  const rev = `${Date.now()}-${Math.random().toString(36).slice(2)}`

  wallpapers[index] = {
    media: true,
    editbale: true,
    ...(active === undefined ? {} : { active }),
    ...(fit && { fit }),
    rev,
  }
  wallpaper.cache(wallpapers)

  await chrome.storage.local.set({ wallpapers })

  preview.style.backgroundImage = `url(${URL.createObjectURL(value.image)})`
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
    window.setting_box.appendChild(video)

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

event.on('setting_close', () => setting.toggle(false))
event.on('setting_open', () => setting.toggle(true))

event.on('setting_backup', async () => {
  const slots = {}

  for (const [slot, { image, video }] of await media.all()) {
    slots[slot] = { image: await blobToDataUrl(image), video: video ? await blobToDataUrl(video) : null }
  }

  const noteImages = {}

  for (const [hash, { blob }] of await images.all()) {
    noteImages[hash] = await blobToDataUrl(blob)
  }

  const data = {
    local: await chrome.storage.local.get(),
    storage: Object.fromEntries(Object.entries(window.localStorage).filter(notIndex)),
    media: slots,
    images: noteImages,
  }

  const blob = new Blob([JSON.stringify(data)], { type: 'text/plain' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')

  anchor.href = url
  anchor.download = `sein-backup-${new Date().toLocaleDateString().replace(/\//g, '-')}.json`

  anchor.click()
  URL.revokeObjectURL(url)
})

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

// Parse a backup file and decode its media before anything is touched. Returns null when the file is not a backup
// (or a data URL is corrupt), so a bad file never wipes the current data.
const parseBackup = (text) => {
  try {
    const { local, storage, notes, media: slots, images: noteImages } = JSON.parse(text)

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

    return { local, storage, notes, blobs, imageBlobs, hasMedia: slots !== undefined }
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

    const { local, storage, notes, blobs, imageBlobs, hasMedia } = backup

    try {
      // Restore replaces everything: drop notes (new and legacy format) first, and, when the backup carries
      // wallpaper data, the legacy videos and the media. A notes-only backup leaves the wallpapers alone.
      const replacesMedia = Boolean(local || hasMedia)
      const stale = Object.keys(await chrome.storage.local.get(null)).filter(
        (key) =>
          key === 'notes' ||
          key === 'version' ||
          key.startsWith('note_') ||
          (replacesMedia && key.startsWith('wallpaper_videos_')),
      )

      if (stale.length) {
        await chrome.storage.local.remove(stale)
      }

      if (replacesMedia) {
        await media.clear()
      }

      // A full backup carries the note images; a notes-only one leaves them (its notes may reference them).
      if (local) {
        await images.clear()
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

      // Images first: a note is never written before the images it references.
      for (const [hash, blob] of imageBlobs) {
        if ((await images.put(blob)) !== hash) {
          logger.warning('Restored note image has another hash than its key:', hash)
        }
      }

      if (local) {
        await chrome.storage.local.set(local)
      }

      for (const [slot, value] of blobs) {
        await media.put(slot, value)
      }

      // `notes` is the format of older backups.
      if (notes) {
        await noter.replaceAll(notes)
      }
    } catch (error) {
      logger.error('Restore failed', error)
      return window.alert('Restore failed')
    }

    window.alert('Restore completed')
    window.location.reload()
  })
})

event.on('setting_config_save', () => {
  try {
    storage.config = JSON.parse(window.setting_config_input.value)
  } catch (error) {
    console.error(error)
    return window.alert('Parse and save config error')
  }

  window.alert('Save config success')
})

event.on('setting_wallpaper_toggle', (index, { target }) => {
  chrome.storage.local.get('wallpapers', ({ wallpapers }) => {
    const active = !target.classList.contains('active')

    wallpapers[+index].active = active
    wallpaper.cache(wallpapers)

    chrome.storage.local.set({ wallpapers })

    target.classList.toggle('active', active)
  })
})

event.on('setting_wallpaper_edit', (index, { target }) => {
  index = +index

  const preview = target.parentElement

  pickFile(null, async (file) => {
    const target = targetSize()
    const fitted = isValidSize(target)

    if (file.type.startsWith('video/')) {
      try {
        const size = fitted ? target : { w: holder.w_w, h: holder.w_h }
        const image = await videoPoster(file, size)

        return await saveWallpaper(index, { image, video: file }, preview, fitted && fitKey(target))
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

        if (keepsOriginal(file)) {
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

        return await saveWallpaper(index, { image, video: null }, preview, fit)
      } catch (error) {
        logger.error('Cannot save the image wallpaper', error)
        return alert('Cannot read this image')
      }
    }

    alert('Only accept image or video')
  })
})

export default setting
