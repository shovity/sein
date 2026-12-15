import storage from './core/storage'
import event from './core/event'
import noter from './noter'
import wallpaper from './wallpaper'

const SLOTS = 12
const PER_ROW = 6

const setting = {
  isOpen: false,
}

// Ask for a file, read it with reader[readAs] (readAsText, readAsDataURL), then call onLoad(file, result).
const pickFile = (readAs, onLoad) => {
  const input = document.createElement('input')
  input.type = 'file'

  input.addEventListener(
    'change',
    () => {
      const file = input.files[0]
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

setting.render = () => {
  const walW = Math.floor(window.settings_wallpapers.clientWidth / PER_ROW - 11)
  const walH = Math.floor((walW * holder.w_h) / holder.w_w)
  const size = `width: ${walW}px; height: ${walH}px;`

  // Placeholders until the wallpapers are read.
  window.settings_wallpapers.innerHTML = wallpaperPreview(`${size} background-image: url(/img/placeholder.png)`).repeat(
    SLOTS,
  )

  chrome.storage.local.get('wallpapers', ({ wallpapers }) => {
    window.settings_wallpapers.innerHTML = wallpapers
      .map((wall, index) =>
        wallpaperPreview(
          `${size} background-image: url(${wall.url})`,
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

// Save a new picture (and video, or '' for none) into wallpaper slot `index`, and show it on its preview.
const saveWallpaper = async (index, patch, video, preview) => {
  const { wallpapers } = await chrome.storage.local.get('wallpapers')

  Object.assign(wallpapers[index], patch)
  wallpaper.cache(wallpapers)

  chrome.storage.local.set({
    wallpapers,
    [`wallpaper_videos_${index}`]: video,
  })

  preview.style.backgroundImage = `url(${patch.url})`
}

// Draw the first frame of a video (data URL) as a JPEG data URL.
const videoPoster = (src, type) =>
  new Promise((resolve) => {
    const video = document.createElement('video')
    const source = document.createElement('source')
    const canvas = document.createElement('canvas')

    video.className = 'invisible'
    canvas.className = 'invisible'

    source.setAttribute('src', src)
    source.setAttribute('type', type)
    video.appendChild(source)
    window.setting_box.appendChild(video)

    video.addEventListener('canplaythrough', () => {
      setTimeout(() => {
        canvas.width = video.videoWidth
        canvas.height = video.videoHeight
        window.setting_box.appendChild(canvas)

        canvas.getContext('2d').drawImage(video, 0, 0, video.videoWidth, video.videoHeight)
        const poster = canvas.toDataURL('image/jpeg')

        video.remove()
        canvas.remove()
        resolve(poster)
      }, 200)
    })
  })

event.on('setting_close', () => setting.toggle(false))
event.on('setting_open', () => setting.toggle(true))

event.on('setting_backup', async () => {
  const data = {
    local: await chrome.storage.local.get(),
    storage: window.localStorage,
  }

  const blob = new Blob([JSON.stringify(data)], { type: 'text/plain' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')

  anchor.href = url
  anchor.download = `sein-backup-${new Date().toLocaleDateString().replace(/\//g, '-')}.json`

  anchor.click()
  URL.revokeObjectURL(url)
})

event.on('setting_restore', () => {
  pickFile('readAsText', async (_, text) => {
    // `notes` is the format of older backups.
    const { local, storage, notes } = JSON.parse(text)

    if (storage) {
      Object.assign(window.localStorage, storage)
    }

    if (local) {
      await chrome.storage.local.set(local)
    }

    if (notes) {
      noter.notes = notes
      noter.save()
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

  pickFile('readAsDataURL', async (file, dataUrl) => {
    if (file.type.startsWith('video/')) {
      const poster = await videoPoster(dataUrl, file.type)
      return saveWallpaper(index, { url: poster, video: index }, dataUrl, preview)
    }

    if (file.type.startsWith('image/')) {
      return saveWallpaper(index, { url: dataUrl }, '', preview)
    }

    alert('Only accept image or video')
  })
})

export default setting
